/**
 * Pedidos — do cardápio público e do painel. Status e estoque.
 *
 * Estoque do pedido público: o pedido da vitrine NÃO baixa estoque quando é
 * feito. Ele fica `aberto` com `estoque_baixado = 0` e o estoque só baixa
 * quando o dono confirma (aberto -> preparo). Assim, pedidos falsos de fora
 * não seguram nem zeram o estoque: o pior que fazem é aparecer na lista para
 * o dono recusar. Se na confirmação faltar estoque, o dono vê o aviso e
 * cancela ou ajusta. Cancelar só devolve o que foi baixado.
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
 * Teto do pedido público (vitrine /p/<slug>). O pedido não reserva estoque
 * (só na confirmação do dono), mas um pedido gigante ainda atrapalha a lista
 * do dono. Pedido maior a loja faz pelo painel ou pelo WhatsApp.
 */
export const MAX_ITENS_PEDIDO = 30;
export const MAX_QTD_POR_PRODUTO = 20;
export const MAX_UNIDADES_PEDIDO = 100;
/** Pedidos da vitrine esperando a loja confirmar, por telefone. */
export const MAX_ABERTOS_POR_TELEFONE = 3;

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

/**
 * Confere o formulário do pedido (sem ler o banco). A rota pública chama
 * isto ANTES de contar no limite: erro de formulário não pesa para quem
 * divide o IP. Devolve o erro, ou null se passa.
 */
export function validarDadosPedido(input: Partial<CriarPedidoInput>): { error: string; status: number } | null {
  const nome = String(input.nome ?? "").trim().slice(0, 80);
  if (nome.length < 2) return { error: "Informe o nome.", status: 400 };
  if (!isValidPhoneBR(String(input.telefone ?? "").trim())) return { error: "Telefone precisa de DDD.", status: 400 };
  if (!input.termo_aceito) return { error: "Aceite o termo de uso dos dados.", status: 400 };
  const tipo = input.tipo === "entrega" ? "entrega" : "retirada";
  if (tipo === "entrega" && String(input.endereco ?? "").trim().slice(0, 200).length < 5) {
    return { error: "Informe o endereço de entrega.", status: 400 };
  }
  if (!Array.isArray(input.itens) || input.itens.length === 0) {
    return { error: "Escolha pelo menos um produto.", status: 400 };
  }
  for (const item of input.itens) {
    const produtoId = Number(item?.produto_id);
    const qtd = Number(item?.quantidade);
    if (!Number.isInteger(produtoId) || produtoId <= 0 || !Number.isInteger(qtd) || qtd <= 0) {
      return { error: "Item inválido.", status: 400 };
    }
  }
  return null;
}

/**
 * Cria o pedido. Não grava cliente nem mensagem: o cliente novo só entra
 * na lista de clientes, e a mensagem "pedido confirmado" só vai para a
 * fila, quando o dono confirma (aberto -> preparo). Pedido falso não enche
 * a lista de clientes nem a fila de WhatsApp.
 */
export async function criarPedido(input: CriarPedidoInput): Promise<{
  ok: boolean;
  error?: string;
  status?: number;
  pedido?: Record<string, unknown>;
  itens?: unknown[];
}> {
  const tenant = input.tenant;
  const invalido = validarDadosPedido(input);
  if (invalido) return { ok: false, ...invalido };
  // Tamanho máximo dos textos que vêm do pedido público.
  const nome = String(input.nome ?? "").trim().slice(0, 80);
  const tipo = input.tipo === "entrega" ? "entrega" : "retirada";
  const endereco = String(input.endereco ?? "").trim().slice(0, 200);
  const phone = formatPhoneBR(String(input.telefone ?? "").trim());

  // Tudo é conferido ANTES de gravar qualquer coisa. Primeiro TODOS os
  // produtos existem; só depois o estoque. Assim um produto inexistente no
  // fim do pedido não vira oráculo do estoque dos anteriores (409 x 400).
  const produtos: { id: number; name: string; price: number; stock: number }[] = [];
  for (const item of input.itens) {
    const produto = await get<{ id: number; name: string; price: number; stock: number; ativo: number }>(
      "SELECT id, name, price, stock, ativo FROM produtos WHERE id = ? AND tenant_id = ?",
      [Number(item.produto_id), tenant],
    );
    if (!produto || produto.ativo !== 1) return { ok: false, error: "Produto não encontrado.", status: 400 };
    produtos.push(produto);
  }
  const linhas: { produto_id: number; quantidade: number; preco_unitario: number; nome: string }[] = [];
  let total = 0;
  input.itens.forEach((item, i) => {
    const produto = produtos[i];
    const qtd = Number(item.quantidade);
    linhas.push({ produto_id: produto.id, quantidade: qtd, preco_unitario: produto.price, nome: produto.name });
    total += produto.price * qtd;
  });
  // Só confere: a baixa é na confirmação do dono. Sem dizer quanto tem.
  const pedidoPorProduto = new Map<number, number>();
  for (const l of linhas) pedidoPorProduto.set(l.produto_id, (pedidoPorProduto.get(l.produto_id) ?? 0) + l.quantidade);
  for (const produto of produtos) {
    if (produto.stock < (pedidoPorProduto.get(produto.id) ?? 0)) {
      return { ok: false, error: `Estoque insuficiente de ${produto.name}.`, status: 409 };
    }
  }
  total = arredondarCentavos(total);

  // Cliente já cadastrado: o pedido aponta para ele, sem trocar o nome
  // (quem pede pode não ser o dono do telefone). Cliente novo só é criado
  // na confirmação (cliente_id 0 até lá).
  const existing = await get<{ id: number }>(
    "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?",
    [tenant, phone],
  );
  const clienteId = existing?.id ?? 0;

  const identifier = await nextPedidoIdentifier();
  const forma = String(input.forma_pagamento ?? "").trim().toLowerCase().slice(0, 30);
  // Teto de pedidos abertos por telefone conferido na MESMA instrução que
  // grava (INSERT ... SELECT ... WHERE): pedidos em paralelo não furam.
  const res = await run(
    `INSERT INTO pedidos (
       tenant_id, identifier, cliente_id, cliente_nome, cliente_telefone,
       tipo, endereco, total, status, origem, observacoes, forma_pagamento, termo_aceito, estoque_baixado
     ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'aberto', ?, ?, ?, 1, 0
     WHERE (SELECT COUNT(*) FROM pedidos WHERE tenant_id = ? AND cliente_telefone = ? AND status = 'aberto' AND estoque_baixado = 0) < ?`,
    [
      tenant, identifier, clienteId, nome, phone, tipo, endereco, total,
      input.origem ?? "catalogo_publico", String(input.observacoes ?? "").slice(0, 500), forma,
      tenant, phone, MAX_ABERTOS_POR_TELEFONE,
    ],
  );
  if (!res.changes) {
    return {
      ok: false,
      error: `Este telefone já tem ${MAX_ABERTOS_POR_TELEFONE} pedidos esperando a loja confirmar. Fale com a loja.`,
      status: 429,
    };
  }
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

/** Na confirmação: o pedido sem cliente ganha o cliente do telefone (cria se não existe). */
async function ligarCliente(tenant: string, pedidoId: number): Promise<void> {
  const p = await get<{ cliente_id: number; cliente_nome: string; cliente_telefone: string }>(
    "SELECT cliente_id, cliente_nome, cliente_telefone FROM pedidos WHERE id = ? AND tenant_id = ?",
    [pedidoId, tenant],
  );
  if (!p || Number(p.cliente_id) > 0 || !p.cliente_telefone) return;
  await run(
    `INSERT INTO clientes (tenant_id, name, phone)
     SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM clientes WHERE tenant_id = ? AND phone = ?)`,
    [tenant, p.cliente_nome, p.cliente_telefone, tenant, p.cliente_telefone],
  );
  const cliente = await get<{ id: number }>(
    "SELECT id FROM clientes WHERE tenant_id = ? AND phone = ? ORDER BY id LIMIT 1",
    [tenant, p.cliente_telefone],
  );
  if (cliente) {
    await run("UPDATE pedidos SET cliente_id = ? WHERE id = ? AND tenant_id = ? AND cliente_id = 0", [cliente.id, pedidoId, tenant]);
  }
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
    // cancelamentos ao mesmo tempo não devolvem o estoque duas vezes. Só
    // devolve o que foi baixado (pedido da vitrine ainda não confirmado não
    // baixou nada).
    const marcou = await get<{ estoque_baixado: number }>(
      "UPDATE pedidos SET status = 'cancelado', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ? AND estoque_baixado <> 2 RETURNING estoque_baixado",
      [pedidoId, tenant, from],
    );
    if (!marcou) return { ok: false, error: "O pedido mudou de status (ou está sendo confirmado). Atualize a tela." };
    if (Number(marcou.estoque_baixado) === 1) {
      const itens = await query<{ produto_id: number; quantidade: number }>(
        "SELECT produto_id, quantidade FROM pedido_itens WHERE tenant_id = ? AND pedido_id = ?",
        [tenant, pedidoId],
      );
      for (const item of itens) {
        await devolverEstoque(tenant, item.produto_id, item.quantidade);
      }
    }
    await run("DELETE FROM caixa_movimentos WHERE tenant_id = ? AND pedido_id = ?", [tenant, pedidoId]);
  } else if (to === "preparo") {
    // Confirmação do dono. Primeiro marca o pedido como "baixando"
    // (`estoque_baixado` 0 -> 2, numa instrução só) e só então baixa: dois
    // cliques, ou um banco sem a coluna (migração não aplicada: a instrução
    // falha antes de mexer no estoque), nunca baixam duas vezes; e cancelar
    // no meio é recusado (não devolve o que ainda não baixou). No fim, 2 -> 1
    // e status preparo. Faltou algum item: devolve o que baixou, volta para 0
    // e o pedido continua aberto.
    const marcou = await run(
      `UPDATE pedidos SET estoque_baixado = 2, updated_at = datetime('now')
       WHERE id = ? AND tenant_id = ? AND status = ? AND estoque_baixado = 0`,
      [pedidoId, tenant, from],
    );
    if (!marcou.changes) {
      // Pedido antigo (já baixou ao ser feito) só muda o status.
      const antigo = await run(
        "UPDATE pedidos SET status = 'preparo', updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND status = ? AND estoque_baixado = 1",
        [pedidoId, tenant, from],
      );
      if (!antigo.changes) return { ok: false, error: "O pedido mudou de status. Atualize a tela." };
    } else {
      const itens = await query<{ produto_id: number; quantidade: number }>(
        "SELECT produto_id, quantidade FROM pedido_itens WHERE tenant_id = ? AND pedido_id = ?",
        [tenant, pedidoId],
      );
      const baixados: { produto_id: number; quantidade: number }[] = [];
      for (const item of itens) {
        const baixa = await baixarEstoque(tenant, item.produto_id, item.quantidade);
        if (!baixa.ok) {
          for (const b of baixados) await devolverEstoque(tenant, b.produto_id, b.quantidade);
          await run(
            "UPDATE pedidos SET estoque_baixado = 0, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND estoque_baixado = 2",
            [pedidoId, tenant],
          );
          return { ok: false, error: `${baixa.error ?? "Estoque insuficiente."} Ajuste o estoque ou cancele o pedido.` };
        }
        baixados.push(item);
      }
      await run(
        "UPDATE pedidos SET status = 'preparo', estoque_baixado = 1, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND estoque_baixado = 2",
        [pedidoId, tenant],
      );
    }
    await ligarCliente(tenant, pedidoId);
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

/** Página da lista do painel: 100 pedidos, do mais novo para o mais antigo. */
export const PEDIDOS_POR_PAGINA = 100;

/**
 * Lista do painel, em páginas (`antes` = id do último da página anterior).
 * Com muitos pedidos falsos da vitrine, o dono ainda chega aos de verdade
 * (filtro "aguardando confirmação" e "ver mais"), em vez de só os 200 mais
 * novos.
 */
export async function listPedidos(tenant: string, status?: string, antes?: number) {
  const params: unknown[] = [tenant];
  let where = "tenant_id = ?";
  if (status) { where += " AND status = ?"; params.push(status); }
  if (antes && Number.isInteger(antes) && antes > 0) { where += " AND id < ?"; params.push(antes); }
  params.push(PEDIDOS_POR_PAGINA);
  return query(
    `SELECT * FROM pedidos WHERE ${where} ORDER BY id DESC LIMIT ?`,
    params,
  );
}
