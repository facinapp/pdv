/**
 * Plano da loja, uso mensal de produtos novos e carência de 72 horas.
 * Mês civil em America/Sao_Paulo. Venda e pedido não entram na conta.
 */
import { get, run } from "../db.ts";
import { MARCA_PUBLICA, PLG } from "./plg-config.ts";

export const PLG_DDL = `
CREATE TABLE IF NOT EXISTS tenant_plano (
  tenant_id TEXT PRIMARY KEY,
  plano TEXT NOT NULL DEFAULT 'gratis',
  ativado_em TEXT NOT NULL DEFAULT '',
  origem TEXT NOT NULL DEFAULT 'manual',
  carencia_ate TEXT NOT NULL DEFAULT '',
  carencia_mes TEXT NOT NULL DEFAULT '',
  usuarios_extras INTEGER NOT NULL DEFAULT 0,
  pontos_extras INTEGER NOT NULL DEFAULT 0,
  ciclo TEXT NOT NULL DEFAULT '',
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS uso_mensal (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, mes)
);
CREATE TABLE IF NOT EXISTS uso_registro (
  tenant_id TEXT NOT NULL,
  mes TEXT NOT NULL,
  registro_id TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (tenant_id, mes, registro_id)
);
`;

let ddlPronto = false;

export async function ensurePlg(): Promise<void> {
  if (ddlPronto) return;
  const { db } = await import("../db.ts");
  await db().exec(PLG_DDL);
  ddlPronto = true;
}

export function resetPlgDdlForTests(): void {
  ddlPronto = false;
}

interface PlanoRow {
  tenant_id: string;
  plano: string;
  ativado_em: string;
  origem: string;
  carencia_ate: string;
  carencia_mes: string;
  usuarios_extras: number;
  pontos_extras: number;
  ciclo: string;
}

export interface PlanoPainel {
  plano: "gratis" | "pago";
  mes: string;
  uso: number;
  teto: number;
  ilimitado: boolean;
  emCarencia: boolean;
  bloqueado: boolean;
  carenciaAte: string;
  carenciaTexto: string;
  aviso: string;
  mostrarMarca: boolean;
  marca: string;
  usuariosInclusos: number;
  usuariosExtras: number;
  pontosExtras: number;
  ciclo: string;
  proposta: {
    aviso: string;
    mensal: string;
    anualPorMes: string;
    usuarioExtra: string;
    pontoExtra: string;
  };
  fiscal: string;
}

function parte(data: Date, tipo: Intl.DateTimeFormatPartTypes): string {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(data);
  return partes.find((p) => p.type === tipo)?.value ?? "";
}

export function mesSaoPaulo(agora = new Date()): string {
  return `${parte(agora, "year")}-${parte(agora, "month")}`;
}

export function diaSaoPaulo(agora = new Date()): string {
  return `${parte(agora, "year")}-${parte(agora, "month")}-${parte(agora, "day")}`;
}

function reais(centavos: number): string {
  return (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function textoQuando(iso: string): string {
  if (!iso) return "";
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return "";
  const dia = `${parte(data, "day")}/${parte(data, "month")}`;
  const hora = `${parte(data, "hour")}h${parte(data, "minute")}`;
  return `${dia} às ${hora}`;
}

async function garantirPlano(tenant: string): Promise<PlanoRow> {
  await run(
    "INSERT OR IGNORE INTO tenant_plano (tenant_id, plano, origem) VALUES (?, 'gratis', 'manual')",
    [tenant],
  );
  const row = await get<PlanoRow>(
    `SELECT tenant_id, plano, ativado_em, origem, carencia_ate, carencia_mes,
            usuarios_extras, pontos_extras, ciclo
     FROM tenant_plano WHERE tenant_id = ?`,
    [tenant],
  );
  if (!row) throw new Error("Não foi possível ler o plano da loja.");
  return row;
}

async function usoDoMes(tenant: string, mes: string): Promise<number> {
  const row = await get<{ quantidade: number }>(
    "SELECT quantidade FROM uso_mensal WHERE tenant_id = ? AND mes = ?",
    [tenant, mes],
  );
  return Number(row?.quantidade ?? 0);
}

function montar(row: PlanoRow, uso: number, agora: Date): PlanoPainel {
  const pago = row.plano === "pago";
  const mes = mesSaoPaulo(agora);
  const teto = PLG.tetoProdutosGratis;
  const estourou = !pago && uso >= teto && row.carencia_mes === mes && row.carencia_ate !== "";
  const limite = row.carencia_ate ? new Date(row.carencia_ate).getTime() : 0;
  const emCarencia = estourou && limite > agora.getTime();
  const bloqueado = estourou && limite <= agora.getTime();
  const quando = textoQuando(row.carencia_ate);
  let aviso = "";
  if (emCarencia) {
    aviso = `Este mês já tem ${uso} produtos novos, acima de ${teto}. Dá para cadastrar mais até ${quando}. Depois disso, produto novo espera o mês seguinte ou o plano pago. Vender, pedido e caixa seguem normais.`;
  } else if (bloqueado) {
    aviso = `A carência deste mês acabou em ${quando}. Dá para vender, lançar no caixa e ver o que já existe. Produto novo volta no próximo mês, ou no plano pago.`;
  }
  return {
    plano: pago ? "pago" : "gratis",
    mes,
    uso,
    teto,
    ilimitado: pago,
    emCarencia,
    bloqueado,
    carenciaAte: emCarencia || bloqueado ? row.carencia_ate : "",
    carenciaTexto: emCarencia || bloqueado ? quando : "",
    aviso,
    mostrarMarca: !pago,
    marca: MARCA_PUBLICA,
    usuariosInclusos: pago ? PLG.usuariosPagosInclusos : PLG.usuariosGratis,
    usuariosExtras: Number(row.usuarios_extras) || 0,
    pontosExtras: Number(row.pontos_extras) || 0,
    ciclo: row.ciclo || "",
    proposta: {
      aviso: "Proposta de valor, ainda sem cobrança.",
      mensal: reais(PLG.propostaCentavos.planoMensal),
      anualPorMes: reais(PLG.propostaCentavos.planoAnualPorMes),
      usuarioExtra: reais(PLG.propostaCentavos.usuarioExtra),
      pontoExtra: reais(PLG.propostaCentavos.pontoExtra),
    },
    fiscal: "Venda de balcão sem nota fiscal, para MEI.",
  };
}

export async function lerPlano(tenant: string, agora = new Date()): Promise<PlanoPainel> {
  await ensurePlg();
  const row = await garantirPlano(tenant);
  const uso = await usoDoMes(tenant, mesSaoPaulo(agora));
  return montar(row, uso, agora);
}

/** Leitura pública: não cria linha de plano. Sem registro, a marca fica. */
export async function mostrarMarca(tenant: string): Promise<boolean> {
  try {
    await ensurePlg();
    const row = await get<{ plano: string }>(
      "SELECT plano FROM tenant_plano WHERE tenant_id = ?",
      [tenant],
    );
    if (!row) return true;
    return row.plano !== "pago";
  } catch {
    return true;
  }
}

export async function exigirPago(tenant: string, agora = new Date()): Promise<{ ok: true } | { ok: false; error: string }> {
  const plano = await lerPlano(tenant, agora);
  if (plano.plano === "pago") return { ok: true };
  return { ok: false, error: "Isso fica no plano pago. Vender, pedido e caixa continuam no grátis." };
}

/** Antes de inserir o produto. Não mexe em venda, pedido, caixa nem leitura. */
export async function autorizarNovoProduto(
  tenant: string,
  agora = new Date(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  const plano = await lerPlano(tenant, agora);
  if (plano.bloqueado) return { ok: false, error: plano.aviso };
  return { ok: true };
}

/** Conta o produto uma vez no mês. Abre a carência ao cruzar o teto do grátis. */
export async function registrarProduto(
  tenant: string,
  produtoId: number | string,
  agora = new Date(),
): Promise<{ novo: boolean; uso: number }> {
  await ensurePlg();
  const mes = mesSaoPaulo(agora);
  const registro = String(produtoId);
  const ja = await get<{ registro_id: string }>(
    "SELECT registro_id FROM uso_registro WHERE tenant_id = ? AND mes = ? AND registro_id = ?",
    [tenant, mes, registro],
  );
  if (ja) return { novo: false, uso: await usoDoMes(tenant, mes) };
  await run(
    "INSERT INTO uso_registro (tenant_id, mes, registro_id) VALUES (?, ?, ?)",
    [tenant, mes, registro],
  );
  await run(
    `INSERT INTO uso_mensal (tenant_id, mes, quantidade) VALUES (?, ?, 1)
     ON CONFLICT(tenant_id, mes) DO UPDATE SET quantidade = quantidade + 1`,
    [tenant, mes],
  );
  const uso = await usoDoMes(tenant, mes);
  const row = await garantirPlano(tenant);
  if (row.plano !== "pago" && uso >= PLG.tetoProdutosGratis && row.carencia_mes !== mes) {
    const ate = new Date(agora.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
    await run(
      `UPDATE tenant_plano
       SET carencia_ate = ?, carencia_mes = ?, updated_at = datetime('now')
       WHERE tenant_id = ?`,
      [ate, mes, tenant],
    );
  }
  return { novo: true, uso };
}

export async function salvarPlano(
  tenant: string,
  body: { plano?: string; ciclo?: string; usuariosExtras?: number; pontosExtras?: number },
  agora = new Date(),
): Promise<{ ok: true; plano: PlanoPainel } | { ok: false; error: string }> {
  await ensurePlg();
  const row = await garantirPlano(tenant);
  let plano = row.plano;
  if (body.plano !== undefined) {
    if (body.plano !== "gratis" && body.plano !== "pago") {
      return { ok: false, error: "Plano precisa ser grátis ou pago." };
    }
    plano = body.plano;
  }
  let ciclo = row.ciclo || "";
  if (body.ciclo !== undefined) {
    if (body.ciclo !== "" && body.ciclo !== "mensal" && body.ciclo !== "anual") {
      return { ok: false, error: "O ciclo é mensal ou anual." };
    }
    ciclo = body.ciclo;
  }
  let usuarios = Number(row.usuarios_extras) || 0;
  if (body.usuariosExtras !== undefined) {
    if (!Number.isInteger(body.usuariosExtras) || body.usuariosExtras < 0 || body.usuariosExtras > 20) {
      return { ok: false, error: "Usuários extras ficam entre 0 e 20." };
    }
    usuarios = body.usuariosExtras;
  }
  let pontos = Number(row.pontos_extras) || 0;
  if (body.pontosExtras !== undefined) {
    if (!Number.isInteger(body.pontosExtras) || body.pontosExtras < 0 || body.pontosExtras > 10) {
      return { ok: false, error: "Pontos extras ficam entre 0 e 10." };
    }
    pontos = body.pontosExtras;
  }
  const ativado = plano === "pago" ? (row.ativado_em || agora.toISOString()) : "";
  await run(
    `UPDATE tenant_plano
     SET plano = ?, ativado_em = ?, origem = 'manual', ciclo = ?,
         usuarios_extras = ?, pontos_extras = ?, updated_at = datetime('now')
     WHERE tenant_id = ?`,
    [plano, ativado, ciclo, usuarios, pontos, tenant],
  );
  if (plano === "gratis") {
    const mes = mesSaoPaulo(agora);
    const uso = await usoDoMes(tenant, mes);
    const atual = await garantirPlano(tenant);
    if (uso >= PLG.tetoProdutosGratis && atual.carencia_mes !== mes) {
      const ate = new Date(agora.getTime() + PLG.carenciaHoras * 60 * 60 * 1000).toISOString();
      await run(
        `UPDATE tenant_plano SET carencia_ate = ?, carencia_mes = ?, updated_at = datetime('now') WHERE tenant_id = ?`,
        [ate, mes, tenant],
      );
    }
  }
  return { ok: true, plano: await lerPlano(tenant, agora) };
}
