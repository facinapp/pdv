/** Leituras do plano pago: período, produtos que mais saem, lista de compras. */
import { query } from "../db.ts";
import { arredondarCentavos } from "./vendas.ts";
import { caixaDoDia } from "./caixa.ts";
import { diaSaoPaulo } from "./plg.ts";

function diaValido(valor: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(valor);
}

function somarDias(iso: string, dias: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const data = new Date(Date.UTC(y, m - 1, d));
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
}

export async function relatorioPeriodo(tenant: string, de: string, ate: string) {
  const vendas = await query<{ dia: string; qtd: number; total: number }>(
    `SELECT substr(created_at, 1, 10) as dia, COUNT(*) as qtd, COALESCE(SUM(total), 0) as total
     FROM vendas
     WHERE tenant_id = ? AND status = 'fechada'
       AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
     GROUP BY dia ORDER BY dia`,
    [tenant, de, ate],
  );
  const pedidos = await query<{ dia: string; qtd: number; total: number }>(
    `SELECT substr(created_at, 1, 10) as dia, COUNT(*) as qtd, COALESCE(SUM(total), 0) as total
     FROM pedidos
     WHERE tenant_id = ? AND status = 'entregue'
       AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
     GROUP BY dia ORDER BY dia`,
    [tenant, de, ate],
  );
  const porDia = new Map<string, { dia: string; quantidade: number; total: number }>();
  for (const linha of [...vendas, ...pedidos]) {
    const atual = porDia.get(linha.dia) ?? { dia: linha.dia, quantidade: 0, total: 0 };
    atual.quantidade += Number(linha.qtd) || 0;
    atual.total = arredondarCentavos(atual.total + (Number(linha.total) || 0));
    porDia.set(linha.dia, atual);
  }
  const dias = [...porDia.values()].sort((a, b) => a.dia.localeCompare(b.dia));
  const quantidade = dias.reduce((s, d) => s + d.quantidade, 0);
  const total = arredondarCentavos(dias.reduce((s, d) => s + d.total, 0));
  const maisVendidos = await query<{ nome: string; quantidade: number; total: number }>(
    `SELECT nome, SUM(qtd) as quantidade, SUM(valor) as total FROM (
       SELECT p.name as nome, vi.quantidade as qtd, vi.quantidade * vi.preco_unitario as valor
       FROM venda_itens vi
       JOIN vendas v ON v.id = vi.venda_id AND v.tenant_id = vi.tenant_id
       JOIN produtos p ON p.id = vi.produto_id AND p.tenant_id = vi.tenant_id
       WHERE vi.tenant_id = ? AND v.status = 'fechada'
         AND substr(v.created_at, 1, 10) >= ? AND substr(v.created_at, 1, 10) <= ?
       UNION ALL
       SELECT pi.nome as nome, pi.quantidade as qtd, pi.quantidade * pi.preco_unitario as valor
       FROM pedido_itens pi
       JOIN pedidos ped ON ped.id = pi.pedido_id AND ped.tenant_id = pi.tenant_id
       WHERE pi.tenant_id = ? AND ped.status = 'entregue'
         AND substr(ped.created_at, 1, 10) >= ? AND substr(ped.created_at, 1, 10) <= ?
     )
     GROUP BY nome ORDER BY quantidade DESC, nome ASC LIMIT 8`,
    [tenant, de, ate, tenant, de, ate],
  );
  return {
    de,
    ate,
    quantidade,
    total,
    ticketMedio: quantidade > 0 ? arredondarCentavos(total / quantidade) : 0,
    dias,
    maisVendidos: maisVendidos.map((item) => ({
      nome: item.nome,
      quantidade: Number(item.quantidade) || 0,
      total: arredondarCentavos(Number(item.total) || 0),
    })),
  };
}

export function periodoPadrao(agora = new Date()): { de: string; ate: string } {
  const ate = diaSaoPaulo(agora);
  const de = `${ate.slice(0, 8)}01`;
  return { de, ate };
}

export function validarPeriodo(de: string, ate: string): string | null {
  if (!diaValido(de) || !diaValido(ate)) return "Informe o período com datas válidas.";
  if (de > ate) return "A data inicial precisa vir antes da final.";
  return null;
}

export async function caixaPeriodo(tenant: string, de: string, ate: string) {
  const dias: { dia: string; total: number; entradas: number; saidas: number; por_forma: Record<string, number> }[] = [];
  let cursor = de;
  let guard = 0;
  while (cursor <= ate && guard < 62) {
    const caixa = await caixaDoDia(tenant, cursor);
    dias.push({
      dia: cursor,
      total: caixa.total,
      entradas: caixa.entradas,
      saidas: caixa.saidas,
      por_forma: caixa.por_forma,
    });
    cursor = somarDias(cursor, 1);
    guard += 1;
  }
  const total = arredondarCentavos(dias.reduce((s, d) => s + d.total, 0));
  const porForma: Record<string, number> = { pix: 0, dinheiro: 0, cartao: 0 };
  for (const dia of dias) {
    for (const [forma, valor] of Object.entries(dia.por_forma)) {
      porForma[forma] = arredondarCentavos((porForma[forma] ?? 0) + Number(valor));
    }
  }
  const primeiro = dias[0]?.total ?? 0;
  const ultimo = dias[dias.length - 1]?.total ?? 0;
  return { de, ate, total, porForma, dias, comparativo: arredondarCentavos(ultimo - primeiro) };
}

export async function listaCompras(tenant: string) {
  const desde = somarDias(diaSaoPaulo(), -30);
  const rows = await query<{
    id: number; name: string; stock: number; estoque_minimo: number; giro: number;
  }>(
    `SELECT p.id, p.name, p.stock, p.estoque_minimo,
        COALESCE((
          SELECT SUM(vi.quantidade) FROM venda_itens vi
          JOIN vendas v ON v.id = vi.venda_id AND v.tenant_id = vi.tenant_id
          WHERE vi.tenant_id = p.tenant_id AND vi.produto_id = p.id AND v.status = 'fechada'
            AND substr(v.created_at, 1, 10) >= ?
        ), 0) + COALESCE((
          SELECT SUM(pi.quantidade) FROM pedido_itens pi
          JOIN pedidos ped ON ped.id = pi.pedido_id AND ped.tenant_id = pi.tenant_id
          WHERE pi.tenant_id = p.tenant_id AND pi.produto_id = p.id AND ped.status = 'entregue'
            AND substr(ped.created_at, 1, 10) >= ?
        ), 0) as giro
     FROM produtos p
     WHERE p.tenant_id = ? AND p.ativo = 1 AND p.stock <= p.estoque_minimo
     ORDER BY p.stock ASC, p.name ASC`,
    [desde, desde, tenant],
  );
  return rows.map((p) => {
    const giro = Number(p.giro) || 0;
    const falta = Math.max(0, Number(p.estoque_minimo) - Number(p.stock));
    const peloGiro = Math.max(0, giro - Number(p.stock));
    return {
      id: p.id,
      name: p.name,
      stock: Number(p.stock) || 0,
      estoque_minimo: Number(p.estoque_minimo) || 0,
      giro,
      comprar: Math.max(falta, peloGiro),
    };
  }).filter((p) => p.comprar > 0);
}
