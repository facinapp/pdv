/**
 * API pública — /api/public/*. Só dados do tenant do link.
 *
 * O pedido público baixa estoque de verdade, então tem limite: por IP em
 * cada loja e pelo total da loja na hora (core/limite.ts), no máximo
 * MAX_ITENS_PEDIDO linhas e MAX_UNIDADES_PEDIDO unidades por pedido, e só
 * para loja que existe. O Pix é o da própria loja (Ajustes).
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, nomeExibido, pixDaLoja, whatsappDaLoja } from "../lib/settings.ts";
import { buildPixPayload } from "../core/pix.ts";
import { ipDoPedido, mensagemBloqueio, registrarTentativa, segundosBloqueado, type RegraLimite } from "../core/limite.ts";
import { criarPedido, validarPedidoPublico } from "../lib/pedidos.ts";
import { ensureSeeded, listProdutos } from "../seed.ts";
import { carregarPedidoFila, gerarFilaParaPedido } from "../lib/lembretes.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { MARCA_PUBLICA } from "../lib/plg-config.ts";
import { mostrarMarca } from "../lib/plg.ts";

export const publicRoutes = new Hono();

const HORA = 60 * 60 * 1000;
/** Pedidos públicos por IP em cada loja: 10 por hora. */
export const LIMITE_PEDIDO_IP: RegraLimite = { max: 10, janelaMs: HORA, bloqueioMs: HORA };
/** Pedidos públicos por loja (todos os IPs somados): 60 por hora. */
export const LIMITE_PEDIDO_LOJA: RegraLimite = { max: 60, janelaMs: HORA, bloqueioMs: HORA };

async function lojaExiste(tenant: string): Promise<boolean> {
  const row = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  return !!row;
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const nome = await nomeExibido(tenant, c.env?.FACIN_SHOP_NAME);
  const env = c.env as Record<string, unknown> | undefined;
  const whatsapp = whatsappDaLoja(settings, tenant, env, tenantRow?.whatsapp);
  const pix = { configurado: !!pixDaLoja(settings, tenant, env, nome) };
  return c.json({
    tenant,
    nome,
    whatsapp,
    endereco: settings.endereco,
    pix: { configurado: pix.configurado },
    mostrarMarca: await mostrarMarca(tenant),
    marca: MARCA_PUBLICA,
    fiscal: "Esta loja vende sem nota fiscal: o facin PDV não emite nota fiscal.",
  });
});

publicRoutes.get("/api/public/produtos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const produtos = await listProdutos(tenant);
  const categorias = [...new Set((produtos as { category: string }[]).map((p) => p.category))];
  return c.json({ produtos, categorias });
});

// Acompanhar pedido: só com o código (PED-N) E o telefone do pedido. Só o
// telefone não lista nada (qualquer um saberia o que a pessoa comprou).
// Devolve só código, tipo, total, status, data e forma de pagamento.
publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = String(c.req.query("telefone") ?? "");
  const codigo = String(c.req.query("codigo") ?? "").trim().toUpperCase();
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Telefone precisa de DDD." }, 400);
  if (!/^PED-\d{1,12}$/.test(codigo)) return c.json({ error: "Informe o código do pedido (PED-…)." }, 400);
  const phone = formatPhoneBR(telefone);
  const pedidos = await query(
    `SELECT identifier, tipo, total, status, created_at, forma_pagamento
     FROM pedidos WHERE tenant_id = ? AND cliente_telefone = ? AND identifier = ?
     ORDER BY created_at DESC LIMIT 1`,
    [tenant, phone, codigo],
  );
  return c.json({ pedidos });
});

publicRoutes.post("/api/public/pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    nome?: string; telefone?: string; tipo?: string; endereco?: string;
    observacoes?: string; forma_pagamento?: string; termo_aceito?: boolean;
    itens?: { produto_id: number; quantidade: number }[];
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  if (!(await lojaExiste(tenant))) return c.json({ error: "Loja não encontrada." }, 404);
  const invalido = validarPedidoPublico(body.itens);
  if (invalido) return c.json({ error: invalido }, 400);
  // Limite de pedidos: cada pedido baixa estoque real. Conta por IP dentro
  // da loja e pelo total da loja, para ninguém esvaziar o estoque de fora.
  const chaves = [`pedido:${tenant}:${ipDoPedido(c)}`, `pedido-loja:${tenant}`];
  const espera = await segundosBloqueado(chaves);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await criarPedido({
    tenant,
    nome: body.nome ?? "",
    telefone: body.telefone ?? "",
    tipo: body.tipo === "entrega" ? "entrega" : "retirada",
    endereco: body.endereco,
    observacoes: body.observacoes,
    forma_pagamento: body.forma_pagamento,
    termo_aceito: Boolean(body.termo_aceito),
    itens: body.itens ?? [],
    origem: "catalogo_publico",
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400);
  await registrarTentativa(chaves[0], LIMITE_PEDIDO_IP);
  await registrarTentativa(chaves[1], LIMITE_PEDIDO_LOJA);

  const shopName = await nomeExibido(tenant, c.env?.FACIN_SHOP_NAME);
  const pedidoId = Number((result.pedido as { id: number }).id);
  const apt = await carregarPedidoFila(tenant, pedidoId);
  if (apt) await gerarFilaParaPedido(tenant, shopName, apt);

  const pix = pixDaLoja(await getSettings(tenant), tenant, c.env as Record<string, unknown> | undefined, shopName);
  let pixPayload = "";
  if (pix && (body.forma_pagamento ?? "").toLowerCase() === "pix") {
    pixPayload = buildPixPayload({
      chave: pix.chave,
      nome: pix.nome,
      cidade: pix.cidade,
      valor: Number((result.pedido as { total: number }).total),
      txid: String((result.pedido as { identifier: string }).identifier),
    });
  }

  return c.json({
    ok: true,
    identifier: (result.pedido as { identifier: string }).identifier,
    pedido: result.pedido,
    itens: result.itens,
    pix_payload: pixPayload,
  }, 201);
});
