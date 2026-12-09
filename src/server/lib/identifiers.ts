/**
 * Identificadores — VND-N (venda) e PED-N (pedido).
 */
import { get, run } from "../db.ts";

async function nextCounter(key: string, prefix: string): Promise<string> {
  const counter = await get<{ value: string }>(
    "SELECT value FROM _meta WHERE key = ?",
    [key],
  );
  const next = (Number(counter?.value ?? 0) || 0) + 1;
  await run(
    "INSERT INTO _meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [key, String(next)],
  );
  return `${prefix}-${next}`;
}

export async function nextVendaIdentifier(): Promise<string> {
  return nextCounter("venda_counter", "VND");
}

export async function nextPedidoIdentifier(): Promise<string> {
  return nextCounter("pedido_counter", "PED");
}
