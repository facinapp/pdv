/**
 * Venda no balcão — produtos, quantidades, desconto, pagamento, baixa de estoque.
 */
import { get, query, run } from "../db.ts";
import { nextVendaIdentifier } from "./identifiers.ts";
import { baixarEstoque, devolverEstoque } from "./estoque.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";

export interface ItemVendaInput {
  produto_id: number;
  quantidade: number;
}

export interface CriarVendaInput {
  tenant: string;
  itens: ItemVendaInput[];
  desconto?: number;
  forma_pagamento: string;
  cliente_nome?: string;
  cliente_telefone?: string;
  observacoes?: string;
}

const FORMAS = new Set(["pix", "dinheiro", "cartao"]);

export function arredondarCentavos(valor: number): number {
  return Math.round(valor * 100) / 100;
}

export async function criarVenda(input: CriarVendaInput): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  venda?: Record<string, unknown>;
  itens?: unknown[];
}> {
  const tenant = input.tenant;
  const forma = String(input.forma_pagamento ?? "").trim().toLowerCase().slice(0, 30);
  if (!FORMAS.has(forma)) return { ok: false, error: "Forma de pagamento inválida. Use Pix, dinheiro ou cartão.", status: 400 };
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return { ok: false, error: "Inclua pelo menos um produto.", status: 400 };
  }
  const desconto = arredondarCentavos(Number(input.desconto ?? 0));
  if (!Number.isFinite(desconto) || desconto < 0) {
    return { ok: false, error: "Desconto inválido.", status: 400 };
  }

  let clienteId = 0;
  const telefone = String(input.cliente_telefone ?? "").trim();
  const nome = String(input.cliente_nome ?? "").trim();
  if (telefone) {
    if (!isValidPhoneBR(telefone)) {
      return { ok: false, error: "Telefone do cliente precisa de DDD.", status: 400 };
    }
    const phone = formatPhoneBR(telefone);
    const existing = await get<{ id: number }>(
      "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?",
      [tenant, phone],
    );
    if (existing) {
      clienteId = existing.id;
      if (nome) {
        await run("UPDATE clientes SET name = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?", [nome, clienteId, tenant]);
      }
    } else {
      const res = await run(
        "INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)",
        [tenant, nome || "Cliente", phone],
      );
      clienteId = Number(res.lastInsertRowid);
    }
  }

  const linhas: { produto_id: number; quantidade: number; preco_unitario: number; name: string }[] = [];
  let subtotal = 0;
  for (const item of input.itens) {
    const produtoId = Number(item.produto_id);
    const qtd = Number(item.quantidade);
    if (!Number.isInteger(produtoId) || produtoId <= 0 || !Number.isInteger(qtd) || qtd <= 0) {
      return { ok: false, error: "Item inválido.", status: 400 };
    }
    const produto = await get<{ id: number; name: string; price: number; stock: number; ativo: number }>(
      "SELECT id, name, price, stock, ativo FROM produtos WHERE id = ? AND tenant_id = ?",
      [produtoId, tenant],
    );
    if (!produto || produto.ativo !== 1) return { ok: false, error: "Produto não encontrado.", status: 400 };
    if (produto.stock < qtd) {
      return {
        ok: false,
        error: `Estoque insuficiente de ${produto.name}. Disponível: ${produto.stock}.`,
        status: 409,
      };
    }
    linhas.push({ produto_id: produtoId, quantidade: qtd, preco_unitario: produto.price, name: produto.name });
    subtotal += produto.price * qtd;
  }
  subtotal = arredondarCentavos(subtotal);
  if (desconto > subtotal) return { ok: false, error: "Desconto maior que o total.", status: 400 };
  const total = arredondarCentavos(subtotal - desconto);

  // Baixa estoque item a item; se falhar no meio, devolve o que já baixou.
  const baixados: { produto_id: number; quantidade: number }[] = [];
  for (const linha of linhas) {
    const baixa = await baixarEstoque(tenant, linha.produto_id, linha.quantidade);
    if (!baixa.ok) {
      for (const b of baixados) await devolverEstoque(tenant, b.produto_id, b.quantidade);
      return { ok: false, error: baixa.error, status: 409 };
    }
    baixados.push({ produto_id: linha.produto_id, quantidade: linha.quantidade });
  }

  const identifier = await nextVendaIdentifier();
  const res = await run(
    `INSERT INTO vendas (tenant_id, identifier, cliente_id, total, desconto, forma_pagamento, status, observacoes)
     VALUES (?, ?, ?, ?, ?, ?, 'fechada', ?)`,
    [tenant, identifier, clienteId, total, desconto, forma, String(input.observacoes ?? "").slice(0, 500)],
  );
  const vendaId = Number(res.lastInsertRowid);
  for (const linha of linhas) {
    await run(
      "INSERT INTO venda_itens (tenant_id, venda_id, produto_id, quantidade, preco_unitario) VALUES (?, ?, ?, ?, ?)",
      [tenant, vendaId, linha.produto_id, linha.quantidade, linha.preco_unitario],
    );
  }

  const hoje = new Date().toISOString().slice(0, 10);
  await run(
    `INSERT INTO caixa_movimentos (tenant_id, data, tipo, valor, forma_pagamento, descricao, venda_id)
     VALUES (?, ?, 'entrada', ?, ?, ?, ?)`,
    [tenant, hoje, total, forma, `Venda ${identifier}`, vendaId],
  );

  const venda = await get("SELECT * FROM vendas WHERE id = ? AND tenant_id = ?", [vendaId, tenant]);
  const itens = await query(
    `SELECT vi.*, p.name as produto_name FROM venda_itens vi
     LEFT JOIN produtos p ON p.id = vi.produto_id AND p.tenant_id = vi.tenant_id
     WHERE vi.tenant_id = ? AND vi.venda_id = ?`,
    [tenant, vendaId],
  );
  return { ok: true, venda: venda ?? undefined, itens };
}

export async function cancelarVenda(tenant: string, vendaId: number): Promise<{ ok: boolean; error?: string }> {
  const venda = await get<{ id: number; status: string; identifier: string }>(
    "SELECT id, status, identifier FROM vendas WHERE id = ? AND tenant_id = ?",
    [vendaId, tenant],
  );
  if (!venda) return { ok: false, error: "Venda não encontrada." };
  if (venda.status === "cancelada") return { ok: false, error: "Venda já cancelada." };
  // Marca como cancelada ANTES de devolver o estoque, e só se ainda não
  // estava: dois cancelamentos ao mesmo tempo não devolvem os itens duas vezes.
  const marcou = await run(
    "UPDATE vendas SET status = 'cancelada', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status != 'cancelada'",
    [vendaId, tenant],
  );
  if (!marcou.changes) return { ok: false, error: "Venda já cancelada." };
  const itens = await query<{ produto_id: number; quantidade: number }>(
    "SELECT produto_id, quantidade FROM venda_itens WHERE tenant_id = ? AND venda_id = ?",
    [tenant, vendaId],
  );
  for (const item of itens) {
    await devolverEstoque(tenant, item.produto_id, item.quantidade);
  }
  await run(
    "DELETE FROM caixa_movimentos WHERE tenant_id = ? AND venda_id = ?",
    [tenant, vendaId],
  );
  return { ok: true };
}
