/**
 * Pedidos — do cardápio público e do painel. Status e estoque.
 */
import { get, query, run } from "../db.ts";
import { nextPedidoIdentifier } from "./identifiers.ts";
import { baixarEstoque, devolverEstoque } from "./estoque.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";
import { arredondarCentavos } from "./vendas.ts";

export type StatusPedido = "aberto" | "preparo" | "pronto" | "entregue" | "cancelado";

const TRANSITIONS: Record<string, string[]> = {
  aberto: ["preparo", "cancelado"],
  preparo: ["pronto", "cancelado"],
  pronto: ["entregue", "cancelado"],
  entregue: [],
  cancelado: [],
};

export function canTransitionPedido(from: string, to: string): boolean {
  return (TRANSITIONS[from] ?? []).includes(to);
}

export interface ItemPedidoInput {
  produto_id: number;
  quantidade: number;
}

/**
 * Teto do pedido público (vitrine /p/<slug>): cada pedido baixa estoque real
 * na hora, então um estranho não pode reservar o estoque inteiro num pedido.
 * Pedido maior a loja faz pelo painel ou pelo WhatsApp.
 */
export const MAX_ITENS_PEDIDO = 30;
export const MAX_QTD_POR_PRODUTO = 20;
export const MAX_UNIDADES_PEDIDO = 100;

/** Confere os tetos do pedido público. Devolve a mensagem de erro, ou "" se passa. */
export function validarPedidoPublico(itens: unknown): string {
  if (!Array.isArray(itens) || itens.length === 0) return "Escolha pelo menos um produto.";
  if (itens.length > MAX_ITENS_PEDIDO) return `O pedido cabe até ${MAX_ITENS_PEDIDO} produtos diferentes.`;
  const porProduto = new Map<number, number>();
  let total = 0;
  for (const item of itens as { produto_id?: unknown; quantidade?: unknown }[]) {
    const id = Number(item?.produto_id);
    const qtd = Number(item?.quantidade);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qtd) || qtd <= 0) return "Item inválido.";
    const soma = (porProduto.get(id) ?? 0) + qtd;
    if (soma > MAX_QTD_POR_PRODUTO) {
      return `Cada produto vai até ${MAX_QTD_POR_PRODUTO} unidades no pedido. Para mais, fale com a loja.`;
    }
    porProduto.set(id, soma);
    total += qtd;
  }
  if (total > MAX_UNIDADES_PEDIDO) {
    return `O pedido vai até ${MAX_UNIDADES_PEDIDO} unidades. Para mais, fale com a loja.`;
  }
  return "";
}

export interface CriarPedidoInput {
  tenant: string;
  itens: ItemPedidoInput[];
  nome: string;
  telefone: string;
  tipo: "retirada" | "entrega";
  endereco?: string;
  observacoes?: string;
  forma_pagamento?: string;
  termo_aceito: boolean;
  origem?: string;
}

export async function criarPedido(input: CriarPedidoInput): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  pedido?: Record<string, unknown>;
  itens?: unknown[];
}> {
  const tenant = input.tenant;
  // Tamanho máximo dos textos que vêm do pedido público.
  const nome = String(input.nome ?? "").trim().slice(0, 80);
  const telefoneRaw = String(input.telefone ?? "").trim();
  if (nome.length < 2) return { ok: false, error: "Informe o nome.", status: 400 };
  if (!isValidPhoneBR(telefoneRaw)) return { ok: false, error: "Telefone precisa de DDD.", status: 400 };
  if (!input.termo_aceito) return { ok: false, error: "Aceite o termo de uso dos dados.", status: 400 };
  const tipo = input.tipo === "entrega" ? "entrega" : "retirada";
  const endereco = String(input.endereco ?? "").trim().slice(0, 200);
  if (tipo === "entrega" && endereco.length < 5) {
    return { ok: false, error: "Informe o endereço de entrega.", status: 400 };
  }
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return { ok: false, error: "Escolha pelo menos um produto.", status: 400 };
  }

  const phone = formatPhoneBR(telefoneRaw);
  let clienteId = 0;
  const existing = await get<{ id: number }>(
    "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, phone],
  );
  if (existing) {
    clienteId = existing.id;
    await run(
      "UPDATE clientes SET name = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [nome, clienteId, tenant],
    );
  } else {
    const res = await run(
      "INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)",
      [tenant, nome, phone],
    );
    clienteId = Number(res.lastInsertRowid);
  }

  const linhas: { produto_id: number; quantidade: number; preco_unitario: number; nome: string }[] = [];
  let total = 0;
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
    linhas.push({ produto_id: produtoId, quantidade: qtd, preco_unitario: produto.price, nome: produto.name });
    total += produto.price * qtd;
  }
  total = arredondarCentavos(total);

  const baixados: { produto_id: number; quantidade: number }[] = [];
  for (const linha of linhas) {
    const baixa = await baixarEstoque(tenant, linha.produto_id, linha.quantidade);
    if (!baixa.ok) {
      for (const b of baixados) await devolverEstoque(tenant, b.produto_id, b.quantidade);
      return { ok: false, error: baixa.error, status: 409 };
    }
    baixados.push({ produto_id: linha.produto_id, quantidade: linha.quantidade });
  }

  const identifier = await nextPedidoIdentifier();
  const forma = String(input.forma_pagamento ?? "").trim().toLowerCase().slice(0, 30);
  const res = await run(
    `INSERT INTO pedidos (
       tenant_id, identifier, cliente_id, cliente_nome, cliente_telefone,
       tipo, endereco, total, status, origem, observacoes, forma_pagamento, termo_aceito
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'aberto', ?, ?, ?, 1)`,
    [
      tenant, identifier, clienteId, nome, phone, tipo, endereco, total,
      input.origem ?? "catalogo_publico", String(input.observacoes ?? "").slice(0, 500), forma,
    ],
  );
  const pedidoId = Number(res.lastInsertRowid);
  for (const linha of linhas) {
    await run(
      `INSERT INTO pedido_itens (tenant_id, pedido_id, produto_id, nome, quantidade, preco_unitario)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [tenant, pedidoId, linha.produto_id, linha.nome, linha.quantidade, linha.preco_unitario],
    );
  }

  const pedido = await get("SELECT * FROM pedidos WHERE id = ? AND tenant_id = ?", [pedidoId, tenant]);
  const itens = await query(
    "SELECT * FROM pedido_itens WHERE tenant_id = ? AND pedido_id = ?",
    [tenant, pedidoId],
  );
  return { ok: true, pedido: pedido ?? undefined, itens };
}

export async function atualizarStatusPedido(
  tenant: string,
  pedidoId: number,
  to: string,
  opts: { forma_pagamento?: string } = {},
): Promise<{ ok: boolean; error?: string; pedido?: Record<string, unknown> }> {
  const pedido = await get<Record<string, unknown>>(
    "SELECT * FROM pedidos WHERE id = ? AND tenant_id = ?",
    [pedidoId, tenant],
  );
  if (!pedido) return { ok: false, error: "Pedido não encontrado." };
  const from = String(pedido.status);
  if (!canTransitionPedido(from, to)) {
    return { ok: false, error: `Não dá para mudar de ${from} para ${to}.` };
  }

  if (to === "cancelado") {
    // Marca antes de devolver, e só a partir do status lido: dois
    // cancelamentos ao mesmo tempo não devolvem o estoque duas vezes.
    const marcou = await run(
      "UPDATE pedidos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ?",
      [pedidoId, tenant, from],
    );
    if (!marcou.changes) return { ok: false, error: "O pedido mudou de status. Atualize a tela." };
    const itens = await query<{ produto_id: number; quantidade: number }>(
      "SELECT produto_id, quantidade FROM pedido_itens WHERE tenant_id = ? AND pedido_id = ?",
      [tenant, pedidoId],
    );
    for (const item of itens) {
      await devolverEstoque(tenant, item.produto_id, item.quantidade);
    }
    await run("DELETE FROM caixa_movimentos WHERE tenant_id = ? AND pedido_id = ?", [tenant, pedidoId]);
  } else if (to === "entregue") {
    let forma = String(opts.forma_pagamento ?? pedido.forma_pagamento ?? "").trim().toLowerCase();
    if (!forma) return { ok: false, error: "Informe a forma de pagamento para entregar." };
    await run(
      "UPDATE pedidos SET status = 'entregue', forma_pagamento = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [forma, pedidoId, tenant],
    );
    const data = String(pedido.created_at ?? "").slice(0, 10) || new Date().toISOString().slice(0, 10);
    const existingCaixa = await get<{ id: number }>(
      "SELECT id FROM caixa_movimentos WHERE tenant_id = ? AND pedido_id = ?",
      [tenant, pedidoId],
    );
    if (!existingCaixa) {
      await run(
        `INSERT INTO caixa_movimentos (tenant_id, data, tipo, valor, forma_pagamento, descricao, pedido_id)
         VALUES (?, ?, 'entrada', ?, ?, ?, ?)`,
        [tenant, data, Number(pedido.total), forma, `Pedido ${pedido.identifier}`, pedidoId],
      );
    }
  } else {
    await run(
      "UPDATE pedidos SET status = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [to, pedidoId, tenant],
    );
  }

  const updated = await get("SELECT * FROM pedidos WHERE id = ? AND tenant_id = ?", [pedidoId, tenant]);
  return { ok: true, pedido: updated ?? undefined };
}

export async function getPedido(tenant: string, id: number) {
  return get("SELECT * FROM pedidos WHERE id = ? AND tenant_id = ?", [id, tenant]);
}

export async function listPedidos(tenant: string, status?: string) {
  if (status) {
    return query(
      "SELECT * FROM pedidos WHERE tenant_id = ? AND status = ? ORDER BY created_at DESC LIMIT 200",
      [tenant, status],
    );
  }
  return query(
    "SELECT * FROM pedidos WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 200",
    [tenant],
  );
}
