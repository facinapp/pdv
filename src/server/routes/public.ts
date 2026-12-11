/**
 * API pública — /api/public/*. Só dados do tenant do link.
 */
import { Hono } from "hono";
import { get, query } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { getSettings, nomeExibido } from "../lib/settings.ts";
import { buildPixPayload } from "../lib/pix.ts";
import { criarPedido } from "../lib/pedidos.ts";
import { ensureSeeded, listProdutos } from "../seed.ts";
import { carregarPedidoFila, gerarFilaParaPedido } from "../lib/lembretes.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { MARCA_PUBLICA } from "../lib/plg-config.ts";
import { mostrarMarca } from "../lib/plg.ts";

export const publicRoutes = new Hono();

function pixConfig(env: Record<string, unknown> | undefined) {
  const chave = typeof env?.FACIN_PIX_CHAVE === "string" ? env.FACIN_PIX_CHAVE : "";
  const nome = typeof env?.FACIN_PIX_NOME === "string" ? env.FACIN_PIX_NOME : "";
  const cidade = typeof env?.FACIN_PIX_CIDADE === "string" ? env.FACIN_PIX_CIDADE : "";
  return { chave, nome, cidade, configurado: Boolean(chave && nome) };
}

publicRoutes.get("/api/public/loja", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  const tenantRow = await get<{ nome: string; whatsapp: string }>(
    "SELECT nome, whatsapp FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  const nome = await nomeExibido(tenant, c.env?.FACIN_SHOP_NAME);
  const whatsapp = settings.whatsapp || tenantRow?.whatsapp || (typeof c.env?.FACIN_WHATSAPP === "string" ? c.env.FACIN_WHATSAPP : "");
  const pix = pixConfig(c.env as Record<string, unknown>);
  return c.json({
    tenant,
    nome,
    whatsapp,
    endereco: settings.endereco,
    pix: { configurado: pix.configurado },
    mostrarMarca: await mostrarMarca(tenant),
    marca: MARCA_PUBLICA,
    fiscal: "Venda sem nota fiscal, para MEI.",
  });
});

publicRoutes.get("/api/public/produtos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const produtos = await listProdutos(tenant);
  const categorias = [...new Set((produtos as { category: string }[]).map((p) => p.category))];
  return c.json({ produtos, categorias });
});

publicRoutes.get("/api/public/meus-pedidos", async (c) => {
  await ensureSeeded();
  const tenant = tenantId(c);
  const telefone = String(c.req.query("telefone") ?? "");
  if (!isValidPhoneBR(telefone)) return c.json({ error: "Telefone precisa de DDD." }, 400);
  const phone = formatPhoneBR(telefone);
  const pedidos = await query(
    `SELECT id, identifier, tipo, total, status, created_at, forma_pagamento
     FROM pedidos WHERE tenant_id = ? AND cliente_telefone = ?
     ORDER BY created_at DESC LIMIT 50`,
    [tenant, phone],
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

  const pix = pixConfig(c.env as Record<string, unknown>);
  let pixPayload = "";
  if (pix.configurado && (body.forma_pagamento ?? "").toLowerCase() === "pix") {
    pixPayload = buildPixPayload({
      chave: pix.chave,
      nome: pix.nome,
      cidade: pix.cidade || "BRASIL",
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
