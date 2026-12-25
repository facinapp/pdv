/**
 * Auth de tenants — cadastro de lojas, login e Google.
 *
 * Fluxos:
 *   - POST /api/auth/cadastro: cria a conta da loja (e-mail + senha),
 *     o tenant com slug único e o seed próprio. Devolve token + tenant.
 *   - POST /api/auth/login: e-mail + senha -> token + tenant.
 *   - POST /api/auth/google: id_token do Google (GIS), conferido no Google
 *     (core/google.ts: assinatura, aud, iss, exp, e-mail verificado) ->
 *     conta só pelo google_sub; e-mail já cadastrado sem Google responde
 *     409 (entrar com a senha). Cria o tenant quando é a primeira vez.
 *     Sem GOOGLE_CLIENT_ID, 503.
 *   - POST /api/auth/slug: troca o endereço do tenant uma vez só, antes do
 *     plano pago, movendo TODAS as tabelas do tenant. Endereço com dados
 *     em qualquer tabela é recusado (409); nada do endereço novo é apagado.
 *
 * Limites (core/limite.ts): login com 5 erros por e-mail ou 20 por IP em
 * 15 min bloqueia; cadastro (e-mail ou Google) no máximo 5 por IP por hora.
 *
 * O token é um JWT HMAC com o segredo do tenant (`owner_auth.jwt_secret`),
 * criado junto com a conta. O login por conta nunca depende do PIN.
 */
import { Hono } from "hono";
import { get, run } from "../db.ts";
import { tenantId, slugifyTenant, isValidTenantSlug } from "../lib/tenancy.ts";
import { signOwnerToken, hashPin, verifyPin, hashLegado, generateJwtSecret } from "../core/cripto.ts";
import { verificarIdTokenGoogle } from "../core/google.ts";
import {
  LIMITE_CONTA, LIMITE_IP, LIMITE_CADASTRO, ipDoPedido, tentar,
  limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { requireOwner } from "../lib/auth.ts";
import { lerPlano } from "../lib/plg.ts";
import { seedTenant } from "../seed.ts";
import { nomeExibido } from "../lib/settings.ts";

export const authRoutes = new Hono();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Tabelas com tenant_id que acompanham a troca de slug: TODAS, inclusive
 * plano, uso do mês e configurações (senão o plano e o teto do mês ficavam
 * no endereço antigo).
 */
export const TABELAS_TENANT = [
  "produtos", "clientes", "vendas", "venda_itens", "pedidos", "pedido_itens",
  "caixa_movimentos", "lembretes_fila", "mensagens_agendadas", "mensagem_envios",
  "configuracoes", "owner_auth", "tenant_contas", "tenant_plano", "uso_mensal",
  "uso_registro",
] as const;

async function tenantSecret(tenant: string): Promise<string> {
  const row = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (row?.jwt_secret) return row.jwt_secret;
  await run(
    "INSERT OR IGNORE INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, '', ?)",
    [tenant, generateJwtSecret()],
  );
  const criado = await get<{ jwt_secret: string }>(
    "SELECT jwt_secret FROM owner_auth WHERE tenant_id = ?", [tenant],
  );
  return criado!.jwt_secret;
}

async function issueToken(tenant: string): Promise<string> {
  const secret = await tenantSecret(tenant);
  return signOwnerToken(secret, tenant, 24 * 60 * 60);
}

/**
 * Linhas que uma visita pública antiga criava para qualquer `?tenant=`
 * (o plano grátis lido pela vitrine). São as ÚNICAS que podem ser apagadas
 * de um endereço sem loja, e só quando nenhuma outra tabela tem nada dele.
 */
const SO_LINHA_SOLTA = "SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id = ? AND plano = 'gratis'";

/**
 * Endereço em uso: tem linha em `tenants`, é endereço antigo de alguma
 * loja (`slugs_antigos`) OU tem linha em qualquer tabela com
 * tenant_id (acesso, conta, configurações, produtos, vendas, pedidos,
 * clientes...). Loja antiga criada antes do cadastro (setup de PIN, modo
 * piloto) não tem linha em `tenants`, mas tem dados: continua sendo dela.
 * A única exceção é o plano grátis solto (`SO_LINHA_SOLTA`).
 */
export async function slugOcupado(slug: string): Promise<boolean> {
  if (slug === "default") return true;
  const t = await get<{ tenant_id: string }>("SELECT tenant_id FROM tenants WHERE tenant_id = ?", [slug]);
  if (t) return true;
  // Endereço que uma loja deixou ao trocar: fica reservado para sempre
  // (links, QR e cartões antigos nunca abrem a vitrine e o Pix de outra).
  const antigo = await get<{ slug: string }>("SELECT slug FROM slugs_antigos WHERE slug = ?", [slug]);
  if (antigo) return true;
  for (const table of TABELAS_TENANT) {
    if (table === "tenant_plano") {
      const total = await get<{ n: number }>("SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id = ?", [slug]);
      const soltas = await get<{ n: number }>(SO_LINHA_SOLTA, [slug]);
      if ((total?.n ?? 0) > (soltas?.n ?? 0)) return true;
      continue;
    }
    const row = await get<{ tenant_id: string }>(`SELECT tenant_id FROM ${table} WHERE tenant_id = ? LIMIT 1`, [slug]);
    if (row) return true;
  }
  return false;
}

async function findOrCreateTenantForEmail(
  email: string, nomeLoja: string, googleSub?: string,
): Promise<{ tenant: string; created: boolean }> {
  // Quem chama já conferiu que o e-mail não tem conta. Nunca liga a uma
  // conta existente por aqui (ver /api/auth/google).
  const existing = await get<{ tenant_id: string }>(
    "SELECT tenant_id FROM tenant_contas WHERE email = ?", [email],
  );
  if (existing) throw new Error("e-mail já tem conta");
  let slug = slugifyTenant(nomeLoja) || slugifyTenant(email.split("@")[0]);
  if (!isValidTenantSlug(slug)) slug = `loja-${Date.now().toString(36)}`;
  let candidate = slug;
  let n = 2;
  while (await slugOcupado(candidate)) {
    candidate = `${slug}-${n++}`;
  }
  await run("INSERT INTO tenants (tenant_id, nome, whatsapp) VALUES (?, ?, '')", [candidate, nomeLoja]);
  await run(
    "INSERT INTO tenant_contas (tenant_id, email, nome, senha_hash, google_sub) VALUES (?, ?, ?, '', ?)",
    [candidate, email, nomeLoja, googleSub ?? ""],
  );
  await run(
    "INSERT OR IGNORE INTO configuracoes (tenant_id, nome) VALUES (?, ?)",
    [candidate, nomeLoja],
  );
  // O segredo do token nasce junto com a loja: ninguém cria o acesso
  // dela de fora (o /api/owner/setup não vale para loja cadastrada).
  await tenantSecret(candidate);
  await seedTenant(candidate);
  return { tenant: candidate, created: true };
}

authRoutes.post("/api/auth/cadastro", async (c) => {
  // Conta antes de criar, numa instrução só: rajada em paralelo não passa.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const body = await c.req.json().catch(() => null) as {
    email?: string; senha?: string; nome?: string; nome_loja?: string; nome_estudio?: string;
  } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  const nome = String(body?.nome_loja ?? body?.nome_estudio ?? body?.nome ?? "").trim();
  if (!EMAIL_RE.test(email)) return c.json({ error: "E-mail inválido." }, 400);
  if (senha.length < 6) return c.json({ error: "A senha precisa de pelo menos 6 caracteres." }, 400);
  if (nome.length < 2) return c.json({ error: "Informe o nome da loja." }, 400);
  const dupe = await get<{ email: string }>(
    "SELECT email FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (dupe) return c.json({ error: "Este e-mail já tem conta." }, 409);
  const { tenant } = await findOrCreateTenantForEmail(email, nome);
  const senhaHash = await hashPin(senha);
  await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [senhaHash, email]);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant }, 201);
});

authRoutes.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null) as { email?: string; senha?: string } | null;
  const email = String(body?.email ?? "").trim().toLowerCase();
  const senha = String(body?.senha ?? "");
  if (!EMAIL_RE.test(email) || !senha) return c.json({ error: "E-mail ou senha inválidos." }, 400);
  const chaveConta = `senha:${email}`;
  // Conta a tentativa ANTES de conferir a senha (core `tentar`).
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const conta = await get<{ tenant_id: string; senha_hash: string }>(
    "SELECT tenant_id, senha_hash FROM tenant_contas WHERE email = ?", [email],
  ).catch(() => null);
  if (!conta || !conta.senha_hash || !(await verifyPin(senha, conta.senha_hash))) {
    return c.json({ error: "E-mail ou senha incorretos." }, 401);
  }
  await limparTentativas(chaveConta);
  if (hashLegado(conta.senha_hash)) {
    await run("UPDATE tenant_contas SET senha_hash = ? WHERE email = ?", [await hashPin(senha), email]);
  }
  const token = await issueToken(conta.tenant_id);
  return c.json({ ok: true, token, tenant: conta.tenant_id });
});

authRoutes.post("/api/auth/google", async (c) => {
  const clientId = (c.env as Record<string, unknown> | undefined)?.GOOGLE_CLIENT_ID;
  if (typeof clientId !== "string" || !clientId) {
    return c.json({ error: "O login com Google ainda não foi configurado — entre com e-mail e senha." }, 503);
  }
  const body = await c.req.json().catch(() => null) as { id_token?: string; nome_loja?: string } | null;
  const claims = await verificarIdTokenGoogle(clientId, String(body?.id_token ?? ""));
  if (!claims) return c.json({ error: "Não consegui confirmar sua conta Google — tente de novo." }, 401);
  // Liga só pelo google_sub, e o e-mail do token tem de ser o da conta: um
  // google_sub plantado antes do deploy (o código antigo gravava o `sub` de
  // um token sem assinatura em qualquer conta) não abre a loja da vítima
  // com o Google verdadeiro do atacante. Um e-mail já cadastrado com senha
  // pode ter sido cadastrado por outra pessoa (o cadastro não confirma o
  // e-mail): entrar nele, ou ligar o Google a ele, daria a loja do atacante
  // para a vítima, com o atacante ainda entrando pela senha. Nesse caso, 409.
  const emailToken = String(claims.email ?? "").trim().toLowerCase();
  const conta = await get<{ tenant_id: string; email: string }>(
    "SELECT tenant_id, email FROM tenant_contas WHERE google_sub = ? AND google_sub <> ''", [claims.sub],
  );
  if (conta) {
    if (String(conta.email ?? "").trim().toLowerCase() !== emailToken) {
      return c.json({ error: "Esta conta Google não confere com o e-mail da loja. Entre com o e-mail e a senha." }, 409);
    }
    const token = await issueToken(conta.tenant_id);
    return c.json({ ok: true, token, tenant: conta.tenant_id });
  }
  const porEmail = await get<{ tenant_id: string; senha_hash: string; google_sub: string }>(
    "SELECT tenant_id, senha_hash, COALESCE(google_sub, '') AS google_sub FROM tenant_contas WHERE lower(email) = ?", [emailToken],
  );
  if (porEmail) {
    if (porEmail.senha_hash || porEmail.google_sub) {
      return c.json({
        error: "Este e-mail já tem conta com senha. Entre com o e-mail e a senha.",
      }, 409);
    }
    // Conta sem senha e sem Google (criada pelo Google, com o google_sub
    // zerado no deploy): o Google confirmou este e-mail; liga e entra.
    const ligou = await run(
      "UPDATE tenant_contas SET google_sub = ? WHERE tenant_id = ? AND senha_hash = '' AND COALESCE(google_sub, '') = ''",
      [claims.sub, porEmail.tenant_id],
    );
    if (!ligou.changes) return c.json({ error: "Tente de novo." }, 409);
    const token = await issueToken(porEmail.tenant_id);
    return c.json({ ok: true, token, tenant: porEmail.tenant_id });
  }
  // Primeira entrada pelo Google cria a loja: conta como cadastro.
  const espera = await tentar([[`comecar:${ipDoPedido(c)}`, LIMITE_CADASTRO]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const nome = String(body?.nome_loja ?? claims.nome ?? "").trim() || "Minha loja";
  const { tenant, created } = await findOrCreateTenantForEmail(emailToken, nome, claims.sub);
  const token = await issueToken(tenant);
  return c.json({ ok: true, token, tenant, created }, created ? 201 : 200);
});

/**
 * Troca o endereço (slug) da loja. Uma vez só, e antes do plano pago:
 * depois disso o endereço já está em cartão, anúncio e na conta do
 * thelinkpays (que é o tenant_id), e quem troca é o suporte.
 */
authRoutes.post("/api/auth/slug", async (c) => {
  const tenant = tenantId(c);
  if (!(await requireOwner(c as never))) return c.json({ error: "Login necessário." }, 401);
  const body = await c.req.json().catch(() => null) as { slug?: string } | null;
  const slug = String(body?.slug ?? "").trim().toLowerCase();
  if (!isValidTenantSlug(slug)) return c.json({ error: "Endereço inválido. Use letras minúsculas, números e hífen." }, 400);
  if (slug === tenant) return c.json({ error: "Este já é o endereço da loja." }, 400);
  const atual = await get<{ slug_trocado_em: string }>(
    "SELECT slug_trocado_em FROM tenants WHERE tenant_id = ?", [tenant],
  ).catch(() => null);
  if (!atual || atual.slug_trocado_em) {
    return c.json({ error: "O endereço já foi trocado uma vez. Para trocar de novo, fale com o suporte." }, 403);
  }
  if ((await lerPlano(tenant)).plano === "pago") {
    return c.json({ error: "Com o plano pago ativo, a troca de endereço é feita pelo suporte." }, 403);
  }
  // Em uso por QUALQUER tabela (inclusive loja antiga sem linha em
  // `tenants`): 409, e nada do endereço novo é apagado.
  if (await slugOcupado(slug)) return c.json({ error: "Este endereço já está em uso." }, 409);
  // Sobra só o plano grátis solto de uma visita antiga à vitrine: não é de
  // ninguém e bateria na chave primária no meio da troca.
  await run("DELETE FROM tenant_plano WHERE tenant_id = ? AND plano = 'gratis'", [slug]);
  // Primeiro a linha da loja, numa instrução só e só se o endereço ainda não
  // foi trocado: duas trocas ao mesmo tempo não partem a loja em duas (a
  // segunda não muda nada e recebe 409). Outro endereço tomado no meio bate
  // na chave primária: 409.
  const trocou = await run(
    "UPDATE tenants SET tenant_id = ?, slug_trocado_em = datetime('now') WHERE tenant_id = ? AND slug_trocado_em = ''",
    [slug, tenant],
  ).catch(() => ({ changes: 0 }));
  if (!trocou.changes) return c.json({ error: "Este endereço já está em uso, ou a troca já foi feita. Atualize a tela." }, 409);
  // O endereço antigo fica reservado para esta loja, para sempre.
  await run("INSERT OR IGNORE INTO slugs_antigos (slug, tenant_id) VALUES (?, ?)", [tenant, slug]);
  for (const table of TABELAS_TENANT) {
    await run(`UPDATE ${table} SET tenant_id = ? WHERE tenant_id = ?`, [slug, tenant]);
  }
  const token = await issueToken(slug);
  return c.json({ ok: true, tenant: slug, token });
});

authRoutes.get("/api/auth/me", async (c) => {
  const tenant = tenantId(c);
  return c.json({ tenant, shopName: await nomeExibido(tenant, (c.env as Record<string, unknown> | undefined)?.FACIN_SHOP_NAME) });
});
