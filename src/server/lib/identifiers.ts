/**
 * Identificadores — VND-N (venda) e PED-N (pedido).
 *
 * Cada prefixo tem um contador ÚNICO do D1 (`_meta.venda_counter`,
 * `_meta.pedido_counter`), incrementado numa instrução só
 * (UPDATE ... RETURNING), sem corrida entre dois pedidos. Antes era SELECT e
 * depois gravação: duas vendas ao mesmo tempo pegavam o mesmo número e uma
 * delas falhava com erro 500 depois de já ter baixado o estoque.
 *
 * Na primeira chamada de cada isolate, o contador é alinhado ao maior número
 * já usado na tabela, para nunca repetir um identificador emitido antes.
 */
import { get, run } from "../db.ts";

const alinhados = new Set<string>();

async function alinharContador(key: string, tabela: "vendas" | "pedidos"): Promise<void> {
  await run("INSERT OR IGNORE INTO _meta (key, value) VALUES (?, '0')", [key]);
  const maior = await get<{ n: number | null }>(
    `SELECT MAX(CAST(SUBSTR(identifier, INSTR(identifier, '-') + 1) AS INTEGER)) as n FROM ${tabela}`,
  );
  const n = Number(maior?.n ?? 0);
  if (Number.isFinite(n) && n > 0) {
    await run(
      "UPDATE _meta SET value = CAST(? AS TEXT) WHERE key = ? AND CAST(value AS INTEGER) < ?",
      [n, key, n],
    );
  }
  alinhados.add(key);
}

async function nextCounter(key: string, prefix: string, tabela: "vendas" | "pedidos"): Promise<string> {
  if (!alinhados.has(key)) await alinharContador(key, tabela);
  const row = await get<{ value: string }>(
    "UPDATE _meta SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = ? RETURNING value",
    [key],
  );
  const next = parseInt(row?.value ?? "", 10);
  if (!Number.isFinite(next)) throw new Error("Contador de identificadores indisponível.");
  return `${prefix}-${next}`;
}

/** Próxima venda (único no D1 inteiro). */
export async function nextVendaIdentifier(): Promise<string> {
  return nextCounter("venda_counter", "VND", "vendas");
}

/** Próximo pedido (único no D1 inteiro). */
export async function nextPedidoIdentifier(): Promise<string> {
  return nextCounter("pedido_counter", "PED", "pedidos");
}
