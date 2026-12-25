import { Hono } from "hono";
import { tenantId } from "../lib/tenancy.ts";
import { requireOwner } from "../lib/auth.ts";
import { getSettings, nomeParaAjuste, saveSettings, chavePixValida } from "../lib/settings.ts";

export const settingsRoutes = new Hono();

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

settingsRoutes.get("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const settings = await getSettings(tenant);
  settings.nome = await nomeParaAjuste(tenant);
  return c.json(settings);
});

settingsRoutes.put("/api/settings", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const current = await getSettings(tenant);
  const next = { ...current };
  if (typeof body.nome === "string") next.nome = body.nome.slice(0, 120);
  if (typeof body.whatsapp === "string") next.whatsapp = body.whatsapp.slice(0, 20);
  if (typeof body.endereco === "string") next.endereco = body.endereco.slice(0, 200);
  if (typeof body.retorno_dias === "number" && body.retorno_dias >= 1 && body.retorno_dias <= 365) {
    next.retorno_dias = Math.floor(body.retorno_dias);
  }
  if (typeof body.estoque_minimo_padrao === "number" && body.estoque_minimo_padrao >= 0 && body.estoque_minimo_padrao <= 9999) {
    next.estoque_minimo_padrao = Math.floor(body.estoque_minimo_padrao);
  }
  // Pix da própria loja: CPF/CNPJ, celular +55, e-mail ou chave aleatória.
  if (body.pix_chave !== undefined) {
    const chave = String(body.pix_chave ?? "").trim();
    if (!chavePixValida(chave)) {
      return c.json({ error: "Chave Pix inválida. Use CPF ou CNPJ (só números), celular com +55, e-mail ou a chave aleatória." }, 400);
    }
    next.pix_chave = chave;
  }
  if (typeof body.pix_nome === "string") next.pix_nome = body.pix_nome.trim().slice(0, 25);
  if (typeof body.pix_cidade === "string") next.pix_cidade = body.pix_cidade.trim().slice(0, 15);
  await saveSettings(tenant, next);
  return c.json({ ok: true, settings: next });
});
