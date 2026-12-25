/**
 * Auth do dono — token por tenant, segredo guardado no D1 (`owner_auth`).
 *
 * Cada tenant tem uma linha em `owner_auth` com o segredo que assina o token
 * dele e, quando o dono usa PIN, o hash do PIN (PBKDF2, core/cripto.ts).
 * Contas de e-mail/senha ou Google têm a linha com `pin_hash` vazio.
 *
 * Não existe modo aberto: sem token válido do próprio tenant, as rotas do
 * dono respondem 401, mesmo que a loja ainda não tenha PIN. Também não
 * existe mais Cloudflare Access nem PIN/segredo global por variável de
 * ambiente (FACIN_OWNER_PIN/FACIN_JWT_SECRET): um PIN do Worker valeria para
 * todas as lojas, e o Access aceitava o tenant de qualquer header.
 *
 * O token só vale se foi assinado com o `jwt_secret` deste tenant e traz
 * este tenant no claim.
 */
import { get, run } from "../db.ts";
import { signOwnerToken, verifyOwnerToken, hashPin, verifyPin, hashLegado, isValidPin, isValidPinNovo, generateJwtSecret } from "../core/cripto.ts";
import { tenantId, DEFAULT_TENANT } from "./tenancy.ts";

export interface OwnerClaims {
  tenant: string;
  iss?: string;
}

export { isValidPin, isValidPinNovo };

interface OwnerAuthRow {
  pin_hash: string;
  jwt_secret: string;
}

async function getOwnerAuth(tenant: string): Promise<OwnerAuthRow | null> {
  const row = await get<OwnerAuthRow>(
    "SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row ?? null;
}

/** O tenant já tem PIN? Uma linha de owner_auth com pin_hash vazio (conta
 * de e-mail/Google) NÃO conta como PIN. */
export async function ownerHasPin(_c: unknown, tenant: string): Promise<boolean> {
  const row = await getOwnerAuth(tenant);
  return row !== null && row.pin_hash !== "";
}

/**
 * Primeiro PIN do tenant piloto (`default`): só pelo suporte do facin
 * (header `x-facin-suporte` com o FACIN_SUPORTE_TOKEN, conferido na rota) e
 * só enquanto o `default` não tem PIN. Antes, numa instalação sem nenhuma
 * linha em `owner_auth`, o primeiro visitante anônimo criava o PIN do
 * piloto e lia as vendas dele. Lojas de verdade nascem no cadastro já com
 * a linha criada e criam o PIN logadas na conta.
 */
export async function podeCriarPrimeiroPin(tenant: string, suporte: boolean): Promise<boolean> {
  return suporte && tenant === DEFAULT_TENANT;
}

/**
 * Cria o PIN do dono do piloto pelo suporte. `status` 404 quando o tenant
 * não pode criar PIN por aqui, 409 quando já existe PIN, 400 quando o PIN é
 * inválido. Nunca sobrescreve um PIN que já existe.
 */
export async function setupOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
  suporte = false,
): Promise<{ ok: boolean; status?: 400 | 404 | 409; error?: string }> {
  if (!(await podeCriarPrimeiroPin(tenant, suporte))) {
    return { ok: false, status: 404, error: "Loja não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." };
  }
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 6 a 8 dígitos." };
  const res = await run(
    `INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, ?, ?)
     ON CONFLICT(tenant_id) DO UPDATE SET pin_hash = excluded.pin_hash, updated_at = datetime('now')
     WHERE owner_auth.pin_hash = ''`,
    [tenant, await hashPin(pin), generateJwtSecret()],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta loja." };
  return { ok: true };
}

/** Valida o PIN e devolve o token de sessão (24h). Hash antigo é refeito em PBKDF2. */
export async function loginOwnerPin(
  _c: unknown,
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; token?: string; error?: string }> {
  if (!isValidPin(pin)) return { ok: false, error: "PIN inválido." };
  const row = await getOwnerAuth(tenant);
  if (!row || !row.pin_hash) return { ok: false, error: "Nenhum PIN criado para esta loja." };
  if (!(await verifyPin(pin, row.pin_hash))) {
    return { ok: false, error: "PIN incorreto." };
  }
  if (hashLegado(row.pin_hash)) {
    await run("UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ?", [await hashPin(pin), tenant])
      .catch(() => undefined);
  }
  return { ok: true, token: await signOwnerToken(row.jwt_secret, tenant, 24 * 60 * 60) };
}

/**
 * Valida o token do dono de um pedido. Devolve os claims ou null.
 * Só o Bearer assinado com o segredo do tenant do pedido passa.
 */
export async function verifyOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  const tenant = tenantId(c);
  const auth = c.req?.header?.("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!token) return null;
  const row = await getOwnerAuth(tenant);
  if (!row?.jwt_secret) return null;
  if (!(await verifyOwnerToken(token, row.jwt_secret, tenant))) return null;
  return { tenant, iss: "facin" };
}

/** Guarda de rota do dono: sem login válido, null (a rota responde 401). */
export async function requireOwner(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/** Guarda das rotas `/api/owner/*`. Mesma regra de `requireOwner`. */
export async function requireOwnerStrict(
  c: { env?: Record<string, unknown>; req?: { header?: (name: string) => string | undefined } },
): Promise<OwnerClaims | null> {
  return verifyOwner(c);
}

/**
 * PIN de uma loja que entrou pela conta (e-mail/Google): só com o token do
 * dono, e só quando ainda não há PIN. Trocar um PIN existente é
 * `trocarPin` (pede o PIN atual ou a senha da conta).
 */
export async function criarPinDaConta(
  tenant: string,
  pin: string,
): Promise<{ ok: boolean; status?: 400 | 409; error?: string }> {
  if (!isValidPinNovo(pin)) return { ok: false, status: 400, error: "PIN inválido. Use de 6 a 8 dígitos." };
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ''",
    [await hashPin(pin), tenant],
  );
  if (!res.changes) return { ok: false, status: 409, error: "PIN já criado para esta loja. Para trocar, use Ajustes com o PIN atual ou a senha da conta." };
  return { ok: true };
}

/**
 * Troca (ou cria) o PIN do dono logado. Com PIN já criado, exige o PIN
 * atual OU a senha da conta da loja: um token roubado sozinho não troca o
 * PIN nem tira o dono. Troca também o `jwt_secret` (todo token antigo deixa
 * de valer) e devolve um token novo. A gravação só acontece se o PIN não
 * mudou no meio (`WHERE pin_hash = <lido>`).
 */
export async function trocarPin(
  tenant: string,
  input: { atual?: string; senha?: string; novo: string },
): Promise<{ ok: boolean; status?: 400 | 401 | 409; error?: string; token?: string }> {
  if (!isValidPinNovo(input.novo)) return { ok: false, status: 400, error: "PIN novo inválido. Use de 6 a 8 dígitos." };
  const row = await getOwnerAuth(tenant);
  if (!row) return { ok: false, status: 401, error: "Login necessário." };
  if (row.pin_hash) {
    const atual = String(input.atual ?? "");
    const senha = String(input.senha ?? "");
    let confere = false;
    if (atual && isValidPin(atual)) confere = await verifyPin(atual, row.pin_hash);
    if (!confere && senha) {
      const conta = await get<{ senha_hash: string }>(
        "SELECT senha_hash FROM tenant_contas WHERE tenant_id = ? AND senha_hash <> '' LIMIT 1", [tenant],
      ).catch(() => null);
      if (conta) confere = await verifyPin(senha, conta.senha_hash);
    }
    if (!confere) return { ok: false, status: 401, error: "PIN atual ou senha da conta incorretos." };
  }
  const segredo = generateJwtSecret();
  const res = await run(
    "UPDATE owner_auth SET pin_hash = ?, jwt_secret = ?, updated_at = datetime('now') WHERE tenant_id = ? AND pin_hash = ?",
    [await hashPin(input.novo), segredo, tenant, row.pin_hash],
  );
  if (!res.changes) return { ok: false, status: 409, error: "O PIN mudou agora há pouco. Entre de novo." };
  return { ok: true, token: await signOwnerToken(segredo, tenant, 24 * 60 * 60) };
}
