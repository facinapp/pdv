/**
 * Plano da loja e leituras que ficam no pago.
 * O plano pago vem do thelinkpays (routes/thelinkpays.ts bloqueia o POST
 * do dono) ou do suporte do facin (/api/suporte/plano, com segredo).
 */
import { Hono } from "hono";
import { get } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import { exigirPago, lerPlano, salvarPlano } from "../lib/plg.ts";
import { caixaPeriodo, listaCompras, periodoPadrao, relatorioPeriodo, validarPeriodo } from "../lib/relatorios.ts";

export const planoRoutes = new Hono();

planoRoutes.get("/api/owner/plano", async (c) => {
  return c.json(await lerPlano(tenantId(c)));
});

/** Comparação em tempo constante para o segredo do suporte. */
export function segredoConfere(esperado: string, recebido: string): boolean {
  const a = new TextEncoder().encode(esperado);
  const b = new TextEncoder().encode(recebido);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

/** O pedido traz o segredo do suporte (`x-facin-suporte` = FACIN_SUPORTE_TOKEN)? */
export function pedidoDoSuporte(c: { env?: unknown; req: { header(n: string): string | undefined } }): boolean {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  if (typeof segredo !== "string" || !segredo) return false;
  return segredoConfere(segredo, c.req.header("x-facin-suporte") ?? "");
}

/**
 * Ativação manual do plano pelo suporte do facin (nunca pelo dono).
 * Protegida pelo segredo FACIN_SUPORTE_TOKEN no header `x-facin-suporte`;
 * sem o segredo configurado no Worker, a rota fica desligada (503).
 * A loja vem de `?tenant=` ou `x-facin-tenant` e tem de existir.
 */
planoRoutes.post("/api/suporte/plano", async (c) => {
  const segredo = (c.env as Record<string, unknown> | undefined)?.FACIN_SUPORTE_TOKEN;
  const esperado = typeof segredo === "string" ? segredo : "";
  if (!esperado) return c.json({ error: "A ativação manual do plano não está ligada neste ambiente." }, 503);
  if (!segredoConfere(esperado, c.req.header("x-facin-suporte") ?? "")) {
    return c.json({ error: "Acesso do suporte inválido." }, 401);
  }
  const tenant = tenantId(c as never);
  const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [tenant]).catch(() => null);
  if (!existe) return c.json({ error: "Loja não encontrada." }, 404);
  const body = await c.req.json().catch(() => null) as {
    plano?: string; ciclo?: string; usuariosExtras?: number; pontosExtras?: number;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await salvarPlano(tenant, body);
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, plano: result.plano });
});

planoRoutes.get("/api/owner/relatorios", async (c) => {
  const tenant = tenantId(c);
  const pago = await exigirPago(tenant);
  if (!pago.ok) return c.json({ error: pago.error }, 403);
  const padrao = periodoPadrao();
  const de = c.req.query("de") || padrao.de;
  const ate = c.req.query("ate") || padrao.ate;
  const erro = validarPeriodo(de, ate);
  if (erro) return c.json({ error: erro }, 400);
  return c.json(await relatorioPeriodo(tenant, de, ate));
});

planoRoutes.get("/api/owner/caixa/periodo", async (c) => {
  const tenant = tenantId(c);
  const pago = await exigirPago(tenant);
  if (!pago.ok) return c.json({ error: pago.error }, 403);
  const padrao = periodoPadrao();
  const de = c.req.query("de") || padrao.de;
  const ate = c.req.query("ate") || padrao.ate;
  const erro = validarPeriodo(de, ate);
  if (erro) return c.json({ error: erro }, 400);
  const dias = Math.round((Date.parse(ate) - Date.parse(de)) / 86400000);
  if (dias > 62) return c.json({ error: "O período cabe em 62 dias." }, 400);
  return c.json(await caixaPeriodo(tenant, de, ate));
});

planoRoutes.get("/api/owner/produtos/lista-compras", async (c) => {
  const tenant = tenantId(c);
  const pago = await exigirPago(tenant);
  if (!pago.ok) return c.json({ error: pago.error }, 403);
  return c.json({ itens: await listaCompras(tenant) });
});
