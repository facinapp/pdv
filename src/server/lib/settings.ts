/**
 * Configurações da loja — uma linha por tenant na tabela `configuracoes`.
 */
import { get, run } from "../db.ts";

export interface Settings {
  nome: string;
  whatsapp: string;
  endereco: string;
  retorno_dias: number;
  estoque_minimo_padrao: number;
  /** Pix da própria loja. Sem chave, a venda e o pedido não mostram Pix. */
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
}

export function defaultSettings(): Settings {
  return {
    nome: "",
    whatsapp: "",
    endereco: "",
    retorno_dias: 30,
    estoque_minimo_padrao: 5,
    pix_chave: "",
    pix_nome: "",
    pix_cidade: "",
  };
}

export async function getSettings(tenant: string): Promise<Settings> {
  const row = await get<{
    nome: string; whatsapp: string; endereco: string;
    retorno_dias: number; estoque_minimo_padrao: number;
    pix_chave: string; pix_nome: string; pix_cidade: string;
  }>(
    `SELECT nome, whatsapp, endereco, retorno_dias, estoque_minimo_padrao, pix_chave, pix_nome, pix_cidade
     FROM configuracoes WHERE tenant_id = ?`,
    [tenant],
  ).catch(() => null);
  if (!row) return defaultSettings();
  const base = defaultSettings();
  return {
    nome: row.nome ?? "",
    whatsapp: row.whatsapp ?? "",
    endereco: row.endereco ?? "",
    retorno_dias: Number.isFinite(row.retorno_dias) && row.retorno_dias > 0 ? row.retorno_dias : base.retorno_dias,
    estoque_minimo_padrao: Number.isFinite(row.estoque_minimo_padrao) && row.estoque_minimo_padrao >= 0
      ? row.estoque_minimo_padrao
      : base.estoque_minimo_padrao,
    pix_chave: row.pix_chave ?? "",
    pix_nome: row.pix_nome ?? "",
    pix_cidade: row.pix_cidade ?? "",
  };
}

/** Nome gravado em configuracoes, ou o de tenants quando o campo ainda está vazio. */
export async function nomeParaAjuste(tenant: string): Promise<string> {
  const settings = await getSettings(tenant);
  if (settings.nome.trim()) return settings.nome.trim();
  const row = await get<{ nome: string }>(
    "SELECT nome FROM tenants WHERE tenant_id = ?",
    [tenant],
  ).catch(() => null);
  return row?.nome?.trim() ?? "";
}

/**
 * Nome que a loja mostra: ajuste, depois tenants, depois o ambiente.
 * FACIN_SHOP_NAME e o nome do piloto só valem para o tenant piloto
 * (`default`): numa loja cadastrada, o cliente veria o nome de outra.
 */
export async function nomeExibido(tenant: string, envName?: unknown): Promise<string> {
  const doAjuste = await nomeParaAjuste(tenant);
  if (doAjuste) return doAjuste;
  if (tenant !== "default") return "Sua loja";
  if (typeof envName === "string" && envName.trim()) return envName.trim();
  return "PDV Piloto";
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, retorno_dias, estoque_minimo_padrao,
       pix_chave, pix_nome, pix_cidade, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       retorno_dias = excluded.retorno_dias, estoque_minimo_padrao = excluded.estoque_minimo_padrao,
       pix_chave = excluded.pix_chave, pix_nome = excluded.pix_nome, pix_cidade = excluded.pix_cidade,
       updated_at = datetime('now')`,
    [tenant, settings.nome, settings.whatsapp, settings.endereco, settings.retorno_dias, settings.estoque_minimo_padrao,
     settings.pix_chave, settings.pix_nome, settings.pix_cidade],
  );
}

/**
 * Pix da loja: o das configurações. As variáveis FACIN_PIX_* do Worker só
 * valem para o tenant piloto (`default`), nunca para uma loja cadastrada:
 * o cliente dela pagaria no Pix de outra pessoa.
 */
export function pixDaLoja(
  settings: Settings, tenant: string, env: Record<string, unknown> | undefined, nomeLoja: string,
): { chave: string; nome: string; cidade: string } | null {
  if (settings.pix_chave) {
    return { chave: settings.pix_chave, nome: settings.pix_nome || nomeLoja, cidade: settings.pix_cidade || "BRASIL" };
  }
  if (tenant === "default" && typeof env?.FACIN_PIX_CHAVE === "string" && env.FACIN_PIX_CHAVE.trim()) {
    return {
      chave: env.FACIN_PIX_CHAVE.trim(),
      nome: (typeof env.FACIN_PIX_NOME === "string" && env.FACIN_PIX_NOME.trim()) || nomeLoja,
      cidade: (typeof env.FACIN_PIX_CIDADE === "string" && env.FACIN_PIX_CIDADE.trim()) || "BRASIL",
    };
  }
  return null;
}

/** WhatsApp da loja: ajuste, depois tenants; FACIN_WHATSAPP só no piloto. */
export function whatsappDaLoja(
  settings: Settings, tenant: string, env: Record<string, unknown> | undefined, doCadastro?: string,
): string {
  if (settings.whatsapp) return settings.whatsapp;
  if (doCadastro) return doCadastro;
  if (tenant === "default" && typeof env?.FACIN_WHATSAPP === "string") return env.FACIN_WHATSAPP;
  return "";
}

export { chavePixValida } from "../core/pix.ts";
