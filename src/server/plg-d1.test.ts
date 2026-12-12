/**
 * O exec() do D1 de produção não roda script de várias linhas.
 * A garantia da PLG tem de criar as tabelas comando a comando
 * e nunca derrubar a requisição.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./index.ts";
import type { Database, DbRunResult } from "./db.ts";
import { PLG_DDL, resetPlgDdlForTests } from "./lib/plg.ts";

function schemaSemPlg(): string {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const schema = readFileSync(join(aqui, "schema.sql"), "utf-8");
  return schema
    .replace(/CREATE TABLE IF NOT EXISTS tenant_plano[\s\S]*?;/g, "")
    .replace(/CREATE TABLE IF NOT EXISTS uso_mensal[\s\S]*?;/g, "")
    .replace(/CREATE TABLE IF NOT EXISTS uso_registro[\s\S]*?;/g, "");
}

/** prepare/run de um comando. exec() multilinha lança, como o D1 real. */
function bancoComoD1(sqlite: DatabaseSync): Database {
  return {
    async all<T>(sql: string, params: unknown[] = []): Promise<T[]> {
      return sqlite.prepare(sql).all(...(params as never[])) as T[];
    },
    async get<T>(sql: string, params: unknown[] = []): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...(params as never[])) as T | undefined;
      return row ?? null;
    },
    async run(sql: string, params: unknown[] = []): Promise<DbRunResult> {
      const info = sqlite.prepare(sql).run(...(params as never[]));
      return { lastInsertRowid: info.lastInsertRowid, changes: info.changes };
    },
    async exec(sql: string): Promise<void> {
      const varios = sql.split(";").filter((parte) => parte.trim()).length > 1;
      if (varios || sql.includes("\n")) {
        throw new Error("D1 exec não executa script de várias linhas");
      }
      sqlite.exec(sql);
    },
  };
}

test("plg: D1 que rejeita exec multilinha não derruba /api", async () => {
  resetPlgDdlForTests();
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(schemaSemPlg());
  const db = bancoComoD1(sqlite);
  await assert.rejects(() => db.exec(PLG_DDL), /várias linhas/);

  const app = createApp();
  const env = {
    DB: db as never,
    CF_ACCESS_TEAM_DOMAIN: "facin.cloudflareaccess.com",
    CF_ACCESS_AUD: "a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2",
  };
  const pedir = (path: string) => app.request(path, { headers: { "content-type": "application/json" } }, env);

  const health = await pedir("/api/health");
  assert.equal(health.status, 200);
  const publica = await pedir("/api/public/produtos");
  assert.equal(publica.status, 200);
  const dono = await pedir("/api/owner/plano");
  assert.equal(dono.status, 401);
  assert.notEqual(health.status, 500);
  assert.notEqual(publica.status, 500);
  assert.notEqual(dono.status, 500);

  const tabelas = sqlite.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('tenant_plano', 'uso_mensal', 'uso_registro') ORDER BY name",
  ).all() as { name: string }[];
  assert.deepEqual(tabelas.map((t) => t.name), ["tenant_plano", "uso_mensal", "uso_registro"]);
});
