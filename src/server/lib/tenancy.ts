/**
 * Tenancy facin — nível 2 (dentro do produto).
 *
 * Nível 1 é duro e não está aqui: 1 subdomínio = 1 produto = 1 Worker + 1 D1.
 * `pdv.facin.app` só enxerga o D1 `db-pdv`.
 *
 * Nível 2 é este arquivo: dentro do D1 do produto, cada loja cliente é
 * um `tenant_id`, e TODA query é filtrada por ele.
 */

export const DEFAULT_TENANT = "default";

const TENANT_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export function resolveTenantId(c: {
  env?: Record<string, unknown>;
  req?: { header?: (name: string) => string | undefined; query?: (name: string) => string | undefined | null };
  get?: (key: string) => unknown;
}): string {
  try {
    const fromContext = c.get?.("tenantId");
    if (typeof fromContext === "string" && TENANT_RE.test(fromContext)) return fromContext;
  } catch { /* contexto sem tenant */ }
  try {
    const fromQuery = c.req?.query?.("tenant");
    if (typeof fromQuery === "string" && TENANT_RE.test(fromQuery)) return fromQuery;
  } catch { /* sem query */ }
  const fromHeader = c.req?.header?.("x-facin-tenant");
  if (typeof fromHeader === "string" && TENANT_RE.test(fromHeader)) return fromHeader;
  const fromEnv = c.env?.FACIN_TENANT_ID;
  if (typeof fromEnv === "string" && TENANT_RE.test(fromEnv)) return fromEnv;
  return DEFAULT_TENANT;
}

export function tenantId(c: Parameters<typeof resolveTenantId>[0]): string {
  return resolveTenantId(c);
}

export function productFromHost(host: string | undefined): string {
  if (!host) return "pdv";
  const clean = host.split(":")[0].toLowerCase();
  if (clean.endsWith(".facin.app")) return clean.slice(0, -".facin.app".length) || "pdv";
  return "pdv";
}

export function slugifyTenant(nome: string): string {
  const slug = (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/, "");
  return slug;
}

export function isValidTenantSlug(slug: string): boolean {
  return TENANT_RE.test(slug ?? "") && slug !== "default";
}
