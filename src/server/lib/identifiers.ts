/**
 * Identificadores — VND-N (venda) e PED-N (pedido).
 *
 * Cada prefixo tem um contador ÚNICO do D1 (`_meta.venda_counter`,
 * `_meta.pedido_counter`), incrementado numa instrução só
 * (UPDATE ... RETURNING), sem corrida entre dois pedidos. Antes era SELECT e
 * depois gravação: duas vendas ao mesmo tempo pegavam o mesmo número e uma
 * delas falhava com erro 500 depois de já ter baixado o estoque.
 *
 * O pedido (que o cliente usa para acompanhar na vitrine) ganha ainda um
 * final aleatório de 6 caracteres (30 bits, crypto.getRandomValues), sem
 * letras que confundem: `PED-123-K7Q2MX`. O número sozinho é sequencial, e
 * quem sabe o próprio número acharia o do vizinho. A venda (VND-N) só
 * aparece no painel do dono e continua só com o número.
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

/** Sem 0/O e 1/I: 32 símbolos, 5 bits cada. */
const ALFABETO = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Final aleatório do código público: 6 símbolos = 30 bits. */
export function sufixoAleatorio(tamanho = 6): string {
  const bytes = new Uint8Array(tamanho);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += ALFABETO[b & 31];
  return out;
}

/** Código que a vitrine aceita para acompanhar o pedido. */
export const CODIGO_PEDIDO_PUBLICO = /^PED-\d{1,12}-[2-9A-HJ-NP-Z]{6}$/;
/** Código antigo (só o número): a vitrine recusa e manda falar com a loja. */
export const CODIGO_PEDIDO_ANTIGO = /^PED-\d{1,12}$/;

/** Próximo pedido (único no D1 inteiro), com final aleatório. */
export async function nextPedidoIdentifier(): Promise<string> {
  return `${await nextCounter("pedido_counter", "PED", "pedidos")}-${sufixoAleatorio()}`;
}
