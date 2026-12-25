import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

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

async function loginAs(req: Awaited<ReturnType<typeof setup>>["req"], email: string, senha: string, nomeLoja: string) {
  const cad = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email, senha, nome_loja: nomeLoja }),
  });
  assert.equal(cad.res.status, 201, JSON.stringify(cad.body));
  return { token: cad.body.token as string, tenant: cad.body.tenant as string };
}

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

test("fase3: cadastro cria tenant com seed próprio e slug único; login por e-mail e senha", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lanchonete.com", "senha123", "Lanchonete do Bairro");
  assert.equal(tenant, "lanchonete-do-bairro");
  const produtos = await req(`/api/public/produtos?tenant=${tenant}`, undefined, auth(token));
  assert.equal(produtos.body.produtos.length, 15);
  const piloto = await req("/api/public/produtos");
  assert.equal(piloto.body.produtos.length, 15);
  const dupe = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lanchonete.com", senha: "outra123", nome_loja: "Outro" }),
  });
  assert.equal(dupe.res.status, 409);
  const login = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lanchonete.com", senha: "senha123" }),
  });
  assert.equal(login.res.status, 200);
  assert.equal(login.body.tenant, "lanchonete-do-bairro");
  const wrong = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lanchonete.com", senha: "errada" }),
  });
  assert.equal(wrong.res.status, 401);
});

test("fase3: trocar o slug move o tenant sem perder os dados", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lanchonete.com", "senha123", "Lanchonete do Bairro");
  const prods = await req(`/api/public/produtos?tenant=${tenant}`);
  const produtoId = (prods.body.produtos.find((p: any) => p.name === "X-Burger") as any).id as number;
  const booked = await req(`/api/public/pedidos?tenant=${tenant}`, {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-1111", tipo: "retirada", termo_aceito: true,
      itens: [{ produto_id: produtoId, quantidade: 1 }],
    }),
  }, auth(token));
  assert.equal(booked.res.status, 201);
  const codigo = booked.body.identifier as string;
  const slug = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "lanchonete-bairro" }),
  }, { ...auth(token), "x-facin-tenant": tenant });
  assert.equal(slug.res.status, 200);
  assert.equal(slug.body.tenant, "lanchonete-bairro");
  const soTelefone = await req("/api/public/meus-pedidos?telefone=(81) 99999-1111&tenant=lanchonete-bairro");
  assert.equal(soTelefone.res.status, 400);
  assert.equal(soTelefone.body.pedidos, undefined);
  const meus = await req(`/api/public/meus-pedidos?telefone=(81) 99999-1111&codigo=${codigo}&tenant=lanchonete-bairro`);
  assert.equal(meus.body.pedidos.length, 1);
  assert.equal(meus.body.pedidos[0].identifier, codigo);
  const stale = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(token), "x-facin-tenant": "lanchonete-bairro" });
  assert.equal(stale.res.status, 401);
  const relogin = await req("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lanchonete.com", senha: "senha123" }),
  });
  assert.equal(relogin.res.status, 200);
  assert.equal(relogin.body.tenant, "lanchonete-bairro");
  const bad = await req("/api/auth/slug", {
    method: "POST",
    body: JSON.stringify({ slug: "default" }),
  }, { ...auth(relogin.body.token as string), "x-facin-tenant": "lanchonete-bairro" });
  assert.equal(bad.res.status, 400);
});

test("fase3: cancelar venda devolve estoque e remove do caixa", async () => {
  const { req } = setup();
  const venda = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: 1, quantidade: 2 }],
      forma_pagamento: "cartao",
    }),
  });
  assert.equal(venda.res.status, 201);
  const mid = await req("/api/owner/produtos");
  assert.equal(mid.body.produtos.find((p: any) => p.id === 1).stock, 38);
  const cancel = await req(`/api/owner/vendas/${venda.body.venda.id}/cancelar`, { method: "POST" });
  assert.equal(cancel.res.status, 200);
  const after = await req("/api/owner/produtos");
  assert.equal(after.body.produtos.find((p: any) => p.id === 1).stock, 40);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.body.total, 0);
});

test("fase3: ajustes mostra o nome da loja quando o campo está vazio e salva em configurações", async () => {
  const { req } = setup();
  const { token, tenant } = await loginAs(req, "dona@lanchonete.com", "senha123", "Lanchonete do Bairro");
  const headers = { authorization: `Bearer ${token}`, "x-facin-tenant": tenant };
  const get = await req("/api/settings", undefined, headers);
  assert.equal(get.res.status, 200);
  assert.equal(get.body.nome, "Lanchonete do Bairro");
  const put = await req("/api/settings", {
    method: "PUT",
    body: JSON.stringify({
      nome: "Lanchonete da Esquina",
      whatsapp: "(81) 98888-0000",
      endereco: "Rua das Flores, 10",
    }),
  }, headers);
  assert.equal(put.res.status, 200);
  assert.equal(put.body.settings.nome, "Lanchonete da Esquina");
  const again = await req("/api/settings", undefined, headers);
  assert.equal(again.body.nome, "Lanchonete da Esquina");
  const loja = await req(`/api/public/loja?tenant=${tenant}`);
  assert.equal(loja.body.nome, "Lanchonete da Esquina");
  assert.equal(loja.body.endereco, "Rua das Flores, 10");
  assert.equal(loja.body.whatsapp, "(81) 98888-0000");
});

test("fase3: desconto maior que total é recusado; forma inválida também", async () => {
  const { req } = setup();
  const desconto = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: 12, quantidade: 1 }],
      desconto: 50,
      forma_pagamento: "pix",
    }),
  });
  assert.equal(desconto.res.status, 400);
  const forma = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: 12, quantidade: 1 }],
      forma_pagamento: "cheque",
    }),
  });
  assert.equal(forma.res.status, 400);
});
