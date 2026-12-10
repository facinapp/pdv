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
}

export function defaultSettings(): Settings {
  return {
    nome: "",
    whatsapp: "",
    endereco: "",
    retorno_dias: 30,
    estoque_minimo_padrao: 5,
  };
}

export async function getSettings(tenant: string): Promise<Settings> {
  const row = await get<{
    nome: string; whatsapp: string; endereco: string;
    retorno_dias: number; estoque_minimo_padrao: number;
  }>(
    "SELECT nome, whatsapp, endereco, retorno_dias, estoque_minimo_padrao FROM configuracoes WHERE tenant_id = ?",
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

/** Nome que a loja mostra: ajuste, depois tenants, depois o ambiente. */
export async function nomeExibido(tenant: string, envName?: unknown): Promise<string> {
  const doAjuste = await nomeParaAjuste(tenant);
  if (doAjuste) return doAjuste;
  if (typeof envName === "string" && envName.trim()) return envName.trim();
  return "PDV Piloto";
}

export async function saveSettings(tenant: string, settings: Settings): Promise<void> {
  await run(
    `INSERT INTO configuracoes (tenant_id, nome, whatsapp, endereco, retorno_dias, estoque_minimo_padrao, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(tenant_id) DO UPDATE SET
       nome = excluded.nome, whatsapp = excluded.whatsapp, endereco = excluded.endereco,
       retorno_dias = excluded.retorno_dias, estoque_minimo_padrao = excluded.estoque_minimo_padrao,
       updated_at = datetime('now')`,
    [tenant, settings.nome, settings.whatsapp, settings.endereco, settings.retorno_dias, settings.estoque_minimo_padrao],
  );
}
