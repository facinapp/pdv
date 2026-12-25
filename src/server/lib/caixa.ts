/**
 * Caixa do dia — entradas/saídas por forma de pagamento e fechamento.
 */
import { get, query, run } from "../db.ts";
import { arredondarCentavos } from "./vendas.ts";

export async function caixaDoDia(tenant: string, data: string) {
  const movimentos = await query<{
    id: number; tipo: string; valor: number; forma_pagamento: string; descricao: string;
    venda_id: number; pedido_id: number; created_at: string;
  }>(
    "SELECT * FROM caixa_movimentos WHERE tenant_id = ? AND data = ? ORDER BY created_at ASC",
    [tenant, data],
  );
  const porForma: Record<string, number> = { pix: 0, dinheiro: 0, cartao: 0 };
  let entradas = 0;
  let saidas = 0;
  for (const m of movimentos) {
    const valor = Number(m.valor) || 0;
    if (m.tipo === "saida") {
      saidas += valor;
    } else {
      entradas += valor;
      const forma = m.forma_pagamento in porForma ? m.forma_pagamento : "dinheiro";
      porForma[forma] = arredondarCentavos((porForma[forma] ?? 0) + valor);
    }
  }
  return {
    data,
    movimentos,
    entradas: arredondarCentavos(entradas),
    saidas: arredondarCentavos(saidas),
    total: arredondarCentavos(entradas - saidas),
    por_forma: porForma,
  };
}

export async function registrarMovimento(
  tenant: string,
  opts: { data: string; tipo: "entrada" | "saida"; valor: number; forma_pagamento: string; descricao: string },
): Promise<{ ok: boolean; error?: string; id?: number }> {
  const tipo = opts.tipo === "saida" ? "saida" : "entrada";
  const valor = arredondarCentavos(Number(opts.valor));
  if (!Number.isFinite(valor) || valor <= 0) return { ok: false, error: "Valor inválido." };
  const forma = String(opts.forma_pagamento ?? "dinheiro").trim().toLowerCase().slice(0, 30) || "dinheiro";
  const descricao = String(opts.descricao ?? "").trim().slice(0, 200);
  if (!descricao) return { ok: false, error: "Informe a descrição." };
  const data = String(opts.data ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return { ok: false, error: "Data inválida." };
  const res = await run(
    `INSERT INTO caixa_movimentos (tenant_id, data, tipo, valor, forma_pagamento, descricao)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [tenant, data, tipo, valor, forma, descricao],
  );
  return { ok: true, id: Number(res.lastInsertRowid) };
}

export async function resumoDoDia(tenant: string, data: string) {
  const vendas = await get<{ count: number; receita: number }>(
    `SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as receita FROM vendas
     WHERE tenant_id = ? AND status = 'fechada' AND substr(created_at, 1, 10) = ?`,
    [tenant, data],
  );
  const pedidosAbertos = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM pedidos
     WHERE tenant_id = ? AND status IN ('aberto', 'preparo', 'pronto')`,
    [tenant],
  );
  const pedidosHoje = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM pedidos
     WHERE tenant_id = ? AND substr(created_at, 1, 10) = ? AND status != 'cancelado'`,
    [tenant, data],
  );
  const estoqueBaixo = await get<{ count: number }>(
    `SELECT COUNT(*) as count FROM produtos
     WHERE tenant_id = ? AND ativo = 1 AND stock <= estoque_minimo`,
    [tenant],
  );
  const caixa = await caixaDoDia(tenant, data);
  return {
    data,
    vendas: vendas?.count ?? 0,
    receita_vendas: arredondarCentavos(Number(vendas?.receita ?? 0)),
    pedidos_abertos: pedidosAbertos?.count ?? 0,
    pedidos_hoje: pedidosHoje?.count ?? 0,
    estoque_baixo: estoqueBaixo?.count ?? 0,
    caixa_total: caixa.total,
    por_forma: caixa.por_forma,
  };
}
