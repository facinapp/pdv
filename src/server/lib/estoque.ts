/**
 * Estoque — baixa nunca deixa negativo; cancelamento devolve itens.
 */
import { get, run } from "../db.ts";

export async function baixarEstoque(
  tenant: string,
  produtoId: number,
  quantidade: number,
): Promise<{ ok: boolean; error?: string; stock?: number }> {
  if (!Number.isInteger(quantidade) || quantidade <= 0) {
    return { ok: false, error: "Quantidade inválida." };
  }
  const produto = await get<{ id: number; stock: number; name: string }>(
    "SELECT id, stock, name FROM produtos WHERE id = ? AND tenant_id = ?",
    [produtoId, tenant],
  );
  if (!produto) return { ok: false, error: "Produto não encontrado." };
  if (produto.stock < quantidade) {
    return {
      ok: false,
      error: `Estoque insuficiente de ${produto.name}. Disponível: ${produto.stock}.`,
      stock: produto.stock,
    };
  }
  await run(
    "UPDATE produtos SET stock = stock - ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ? AND stock >= ?",
    [quantidade, produtoId, tenant, quantidade],
  );
  const after = await get<{ stock: number }>(
    "SELECT stock FROM produtos WHERE id = ? AND tenant_id = ?",
    [produtoId, tenant],
  );
  if ((after?.stock ?? -1) < 0) {
    // Segurança extra: nunca deixa negativo.
    await run(
      "UPDATE produtos SET stock = 0, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
      [produtoId, tenant],
    );
    return { ok: false, error: "Estoque insuficiente." };
  }
  return { ok: true, stock: after?.stock };
}

export async function devolverEstoque(
  tenant: string,
  produtoId: number,
  quantidade: number,
): Promise<void> {
  if (!Number.isInteger(quantidade) || quantidade <= 0) return;
  await run(
    "UPDATE produtos SET stock = stock + ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [quantidade, produtoId, tenant],
  );
}

export async function produtosEstoqueBaixo(tenant: string): Promise<unknown[]> {
  return (await import("../db.ts")).query(
    `SELECT * FROM produtos
     WHERE tenant_id = ? AND ativo = 1 AND stock <= estoque_minimo
     ORDER BY stock ASC, name ASC`,
    [tenant],
  );
}
