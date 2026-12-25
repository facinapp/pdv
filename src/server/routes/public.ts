/**
 * API pública — /api/public/*. Só dados do tenant do link, e só de loja que
 * existe (linha em `tenants`, ou o piloto `default`): endereço sem loja dá
 * 404 antes de ler plano, configurações ou gravar qualquer coisa.
 *
 * Pedido público:
 *  - NÃO baixa estoque. O estoque só baixa quando o dono confirma o pedido
 *    (lib/pedidos.ts), então pedidos falsos não seguram nem zeram o estoque.
 *  - Limite só por IP em cada loja (`pub:<loja>:<ip>`, LIMITE_PUBLICO, 10 por
 *    hora), contado ANTES de criar (core `tentar`, atômico). Não há teto
 *    da loja inteira: ele deixava qualquer um travar os pedidos da loja.
 *  - Teto por pedido (linhas e unidades) e por telefone (pedidos abertos).
 * Acompanhar pedido: código E telefone, com limite por IP (LIMITE_CONSULTA).
 * A vitrine não mostra custo nem o estoque exato, só se tem ou não.
 * O Pix é o da própria loja (Ajustes).
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, nomeExibido, pixDaLoja, whatsappDaLoja } from "../lib/settings.ts";
import { buildPixPayload } from "../core/pix.ts";
import { LIMITE_CONSULTA, LIMITE_PUBLICO, ipDoPedido, mensagemBloqueio, tentar } from "../core/limite.ts";
import { criarPedido, validarPedidoPublico } from "../lib/pedidos.ts";
import { ensureSeeded } from "../seed.ts";
import { carregarPedidoFila, gerarFilaParaPedido } from "../lib/lembretes.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { MARCA_PUBLICA } from "../lib/plg-config.ts";
import { mostrarMarca } from "../lib/plg.ts";

export const publicRoutes = new Hono();

async function lojaExiste(tenant: string): Promise<boolean> {
  if (tenant === "default") return true;
  const row = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant],
  );
  return !!row;
}

// Toda rota pública: loja que não existe dá 404 antes de qualquer leitura
// de plano ou configuração (que criavam linhas soltas para o endereço).
publicRoutes.use("/api/public/*", async (c, next) => {
  if (!(await lojaExiste(tenantId(c)))) return c.json({ error: "Loja não encontrada." }, 404);
  await next();
});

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
  // Só o que o cliente precisa: sem custo, sem estoque mínimo e sem o
  // estoque exato (concorrente não lê margem nem giro da loja).
  const linhas = await query<{ id: number; name: string; description: string; category: string; price: number; stock: number }>(
    "SELECT id, name, description, category, price, stock FROM produtos WHERE tenant_id = ? AND ativo = 1 ORDER BY category, name",
    [tenant],
  );
  const produtos = linhas.map((p) => ({
    id: p.id, name: p.name, description: p.description, category: p.category, price: p.price,
    disponivel: Number(p.stock) > 0,
  }));
  const categorias = [...new Set((produtos as { category: string }[]).map((p) => p.category))];
  return c.json({ produtos, categorias });
});

// Acompanhar pedido: só com o código (PED-N) E o telefone do pedido. Só o
// telefone não lista nada (qualquer um saberia o que a pessoa comprou).
// Devolve só código, tipo, total, status, data e forma de pagamento.
// Limite por IP (LIMITE_CONSULTA): ninguém varre PED-1…N com um telefone.
publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const espera = await tentar([[`consulta:${ipDoPedido(c)}`, LIMITE_CONSULTA]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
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
  // Conta ANTES de tudo, numa instrução só: pedido recusado também conta,
  // e uma rajada em paralelo não passa. Só por IP dentro da loja; sem teto
  // da loja inteira (deixaria qualquer um travar a loja de fora).
  const espera = await tentar([[`pub:${tenant}:${ipDoPedido(c)}`, LIMITE_PUBLICO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const invalido = validarPedidoPublico(body.itens);
  if (invalido) return c.json({ error: invalido }, 400);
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
