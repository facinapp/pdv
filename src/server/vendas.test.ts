import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { canTransitionPedido } from "./lib/pedidos.ts";
import { arredondarCentavos } from "./lib/vendas.ts";
import { slugifyTenant, isValidTenantSlug } from "./lib/tenancy.ts";

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

test("dominio: transições de pedido e arredondamento", () => {
  assert.equal(canTransitionPedido("aberto", "preparo"), true);
  assert.equal(canTransitionPedido("aberto", "entregue"), false);
  assert.equal(canTransitionPedido("pronto", "cancelado"), true);
  assert.equal(canTransitionPedido("entregue", "cancelado"), false);
  assert.equal(arredondarCentavos(10.005), 10.01);
  assert.equal(arredondarCentavos(10.004), 10);
});

test("tenancy: slugify e validação de slug", () => {
  assert.equal(slugifyTenant("Lanchonete do Bairro"), "lanchonete-do-bairro");
  assert.equal(slugifyTenant("Açaí & Cia"), "acai-cia");
  assert.equal(isValidTenantSlug("default"), false);
  assert.equal(isValidTenantSlug("minha-loja"), true);
  assert.equal(isValidTenantSlug(""), false);
});

test("API: estoque baixo lista produtos no limite", async () => {
  const { req } = setup();
  const produtos = await req("/api/owner/produtos");
  const id = produtos.body.produtos.find((p: any) => p.name === "X-Burger").id;
  await req(`/api/owner/produtos/${id}`, {
    method: "PUT",
    body: JSON.stringify({ stock: 2, estoque_minimo: 5 }),
  });
  const baixo = await req("/api/owner/produtos/estoque-baixo");
  assert.equal(baixo.res.status, 200);
  assert.ok(baixo.body.produtos.some((p: any) => p.name === "X-Burger"));
});

test("API: pix confirmado manualmente no pedido", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Pix Cliente", telefone: "(81) 97777-6666", tipo: "retirada",
      termo_aceito: true, forma_pagamento: "pix",
      itens: [{ produto_id: 9, quantidade: 1 }],
    }),
  });
  assert.equal(created.res.status, 201);
  const conf = await req(`/api/owner/pedidos/${created.body.pedido.id}/pix-confirmado`, { method: "POST" });
  assert.equal(conf.res.status, 200);
  const detalhe = await req(`/api/owner/pedidos/${created.body.pedido.id}`);
  assert.equal(detalhe.body.pix_confirmado, 1);
});
