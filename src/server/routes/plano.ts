/** Plano da loja e leituras que ficam no pago. */
import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { exigirPago, lerPlano, salvarPlano } from "../lib/plg.ts";
import { caixaPeriodo, listaCompras, periodoPadrao, relatorioPeriodo, validarPeriodo } from "../lib/relatorios.ts";

export const planoRoutes = new Hono();

planoRoutes.get("/api/owner/plano", async (c) => {
  return c.json(await lerPlano(tenantId(c)));
});

planoRoutes.post("/api/owner/plano", async (c) => {
  const body = await c.req.json().catch(() => null) as {
    plano?: string; ciclo?: string; usuariosExtras?: number; pontosExtras?: number;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await salvarPlano(tenantId(c), body);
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
