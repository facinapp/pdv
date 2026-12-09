/**
 * Seed do piloto PDV — cardápio realista de lanchonete em PT-BR, sem dado real.
 */
import { get, query, run } from "./db.ts";

/** [id, name, description, category, price, cost, stock, estoque_minimo] */
const PRODUTOS: ReadonlyArray<readonly [number, string, string, string, number, number, number, number]> = [
  [1, "X-Burger", "Pão, hambúrguer 120g, queijo e molho da casa.", "lanches", 18.9, 8, 40, 5],
  [2, "X-Bacon", "Hambúrguer, queijo, bacon crocante e alface.", "lanches", 22.9, 10, 35, 5],
  [3, "X-Tudo", "Hambúrguer, queijo, bacon, ovo, alface e tomate.", "lanches", 26.9, 12, 30, 5],
  [4, "Hot Dog", "Salsicha, molho, milho, batata palha e queijo.", "lanches", 14.9, 6, 40, 5],
  [5, "Misto Quente", "Pão de forma, queijo e presunto.", "lanches", 12.9, 5, 25, 5],
  [6, "Batata Frita P", "Porção individual crocante.", "porcoes", 12.9, 4, 50, 8],
  [7, "Batata Frita G", "Porção para dividir.", "porcoes", 24.9, 8, 40, 5],
  [8, "Onion Rings", "Anéis de cebola empanados.", "porcoes", 18.9, 7, 30, 5],
  [9, "Refrigerante Lata", "350 ml, gelado.", "bebidas", 6.9, 2.5, 80, 12],
  [10, "Refrigerante 600ml", "Garrafa gelada.", "bebidas", 9.9, 4, 60, 10],
  [11, "Suco Natural", "Laranja ou maracujá, 400 ml.", "bebidas", 11.9, 4, 40, 8],
  [12, "Água Mineral", "500 ml sem gás.", "bebidas", 3.9, 1.2, 100, 15],
  [13, "Milkshake", "Chocolate, morango ou baunilha, 400 ml.", "bebidas", 16.9, 6, 25, 5],
  [14, "Açaí 300ml", "Açaí com banana e granola.", "sobremesas", 14.9, 6, 20, 5],
  [15, "Brownie", "Brownie de chocolate com calda.", "sobremesas", 9.9, 3.5, 20, 4],
];

/** [id, name, phone] */
const CLIENTES: ReadonlyArray<readonly [number, string, string]> = [
  [1, "Ana Souza", "(81) 99911-2233"],
  [2, "Bruno Almeida", "(81) 98822-3344"],
  [3, "Carla Mendes", "(81) 97733-4455"],
];

async function seedIfEmpty(
  table: string,
  cols: string[],
  rows: ReadonlyArray<readonly unknown[]>,
): Promise<void> {
  const row = await get<{ count: number }>(`SELECT COUNT(*) as count FROM ${table}`);
  if ((row?.count ?? 0) > 0) return;
  const placeholders = cols.map(() => "?").join(", ");
  for (const values of rows) {
    await run(`INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`, [...values]);
  }
}

export async function ensureSeeded(): Promise<void> {
  try {
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('venda_counter', '0')");
    await run("INSERT OR IGNORE INTO _meta (key, value) VALUES ('pedido_counter', '0')");
    await run(
      "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES ('default', 'PDV Piloto', '')",
    );
    await seedIfEmpty(
      "produtos",
      ["id", "name", "description", "category", "price", "cost", "stock", "estoque_minimo", "tenant_id"],
      PRODUTOS.map((p) => [...p, "default"] as const),
    );
    await seedIfEmpty(
      "clientes",
      ["id", "name", "phone", "tenant_id"],
      CLIENTES.map((c) => [...c, "default"] as const),
    );
    await run(
      `INSERT OR IGNORE INTO configuracoes (tenant_id, nome, whatsapp, endereco, retorno_dias, estoque_minimo_padrao)
       VALUES ('default', 'PDV Piloto', '', '', 30, 5)`,
    );
  } catch {
    // Sample data must never fail a request; retry on the next one.
  }
}

/**
 * Seed de um tenant novo (cadastro): o mesmo cardápio de exemplo, com
 * ids próprios. Idempotente: se o tenant já tem produtos, não faz nada.
 */
export async function seedTenant(tenant: string): Promise<void> {
  const existing = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM produtos WHERE tenant_id = ?", [tenant],
  );
  if ((existing?.count ?? 0) > 0) return;
  for (const [, name, description, category, price, cost, stock, minimo] of PRODUTOS) {
    await run(
      `INSERT INTO produtos (tenant_id, name, description, category, price, cost, stock, estoque_minimo)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenant, name, description, category, price, cost, stock, minimo],
    );
  }
  await run(
    "INSERT OR IGNORE INTO tenants (tenant_id, nome, whatsapp) VALUES (?, '', '')",
    [tenant],
  );
  await run(
    `INSERT OR IGNORE INTO configuracoes (tenant_id, nome, whatsapp, endereco, retorno_dias, estoque_minimo_padrao)
     VALUES (?, '', '', '', 30, 5)`,
    [tenant],
  );
}

export async function listProdutos(tenant: string): Promise<unknown[]> {
  return query(
    "SELECT * FROM produtos WHERE tenant_id = ? AND ativo = 1 ORDER BY category, name",
    [tenant],
  );
}
