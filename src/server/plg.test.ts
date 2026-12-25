import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { bindDatabase } from "./db.ts";
import { PLG } from "./lib/plg-config.ts";
import { lerPlano, resetPlgDdlForTests } from "./lib/plg.ts";

function setup() {
  resetPlgDdlForTests();
  const { db, sqlite } = makeTestDb();
  bindDatabase(db);
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-teste" };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, sqlite };
}

const produto = (nome: string) => JSON.stringify({ name: nome, price: 5, stock: 10, category: "teste" });

function encher(sqlite: ReturnType<typeof setup>["sqlite"], tenant: string, n: number) {
  const stmt = sqlite.prepare(
    "INSERT INTO produtos (tenant_id, name, price, stock, ativo) VALUES (?, ?, 1, 1, 1)",
  );
  for (let i = 0; i < n; i++) stmt.run(tenant, `Item ${tenant} ${i}`);
}

test("plg: catálogo conta produto ativo uma vez; venda e edição não mudam o total", async () => {
  const { req } = setup();
  const antes = (await req("/api/owner/plano")).body.uso as number;
  assert.equal((await req("/api/owner/plano")).body.plano, "gratis");
  const criado = await req("/api/owner/produtos", { method: "POST", body: produto("Pão de queijo") });
  assert.equal(criado.res.status, 201);
  const id = criado.body.produto.id as number;
  assert.equal((await req("/api/owner/plano")).body.uso, antes + 1);
  const editado = await req(`/api/owner/produtos/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name: "Pão de queijo grande", price: 6 }),
  });
  assert.equal(editado.res.status, 200);
  const venda = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: 1, quantidade: 1 }], forma_pagamento: "pix" }),
  });
  assert.equal(venda.res.status, 201);
  const pedido = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente", telefone: "(81) 99999-8888", tipo: "retirada", termo_aceito: true,
      itens: [{ produto_id: 1, quantidade: 1 }],
    }),
  });
  assert.equal(pedido.res.status, 201);
  assert.equal((await req("/api/owner/plano")).body.uso, antes + 1);
  const exclusao = await req(`/api/owner/produtos/${id}`, { method: "DELETE" });
  assert.equal(exclusao.res.status, 200);
  assert.equal((await req("/api/owner/plano")).body.uso, antes);
});

test("plg: no teto o mês seguinte continua bloqueado; excluir libera vaga", async () => {
  const { req, sqlite } = setup();
  const teto = PLG.tetoProdutosGratis;
  encher(sqlite, "default", teto);
  await req("/api/owner/plano");
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = ?")
    .run("2000-01-01T00:00:00.000Z", "default");
  const agora = await req("/api/owner/produtos", { method: "POST", body: produto("Neste mês") });
  assert.equal(agora.res.status, 403);
  const futuro = await lerPlano("default", new Date("2027-08-01T15:00:00.000Z"));
  assert.equal(futuro.bloqueado, true);
  assert.equal(futuro.uso, teto);
  const id = (sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? ORDER BY id DESC LIMIT 1").get("default") as { id: number }).id;
  const exclusao = await req(`/api/owner/produtos/${id}`, { method: "DELETE" });
  assert.equal(exclusao.res.status, 200);
  assert.equal((await lerPlano("default", new Date("2027-08-01T15:00:00.000Z"))).uso, teto - 1);
  const deNovo = await req("/api/owner/produtos", { method: "POST", body: produto("Vaga liberada") });
  assert.equal(deNovo.res.status, 201);
});

test("plg: teto abre carência sem bloquear; depois só produto novo para", async () => {
  const { req, sqlite } = setup();
  const teto = PLG.tetoProdutosGratis;
  encher(sqlite, "default", teto - 1);
  const noTeto = await req("/api/owner/produtos", { method: "POST", body: produto("Produto do teto") });
  assert.equal(noTeto.res.status, 201);
  const carencia = await req("/api/owner/plano");
  assert.equal(carencia.body.uso, teto);
  assert.equal(carencia.body.emCarencia, true);
  assert.equal(carencia.body.bloqueado, false);
  assert.match(String(carencia.body.aviso), /cadastrar mais/);
  const durante = await req("/api/owner/produtos", { method: "POST", body: produto("Ainda na carência") });
  assert.equal(durante.res.status, 201);
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = ?").run("2000-01-01T00:00:00.000Z", "default");
  const bloqueado = await req("/api/owner/produtos", { method: "POST", body: produto("Depois da carência") });
  assert.equal(bloqueado.res.status, 403);
  assert.match(String(bloqueado.body.error), /carência/i);
  const idVenda = (sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND stock >= 1 LIMIT 1").get("default") as { id: number }).id;
  const venda = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: idVenda, quantidade: 1 }], forma_pagamento: "dinheiro" }),
  });
  assert.equal(venda.res.status, 201);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 200);
  const edicao = await req(`/api/owner/produtos/${noTeto.body.produto.id}`, {
    method: "PUT",
    body: JSON.stringify({ price: 7 }),
  });
  assert.equal(edicao.res.status, 200);
  const leitura = await req("/api/owner/produtos");
  assert.equal(leitura.res.status, 200);
});

test("plg: plano pago cadastra sem limite e tira a marca", async () => {
  const { req, sqlite } = setup();
  encher(sqlite, "default", PLG.tetoProdutosGratis);
  await req("/api/owner/plano");
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = ?")
    .run("2000-01-01T00:00:00.000Z", "default");
  const travado = await req("/api/owner/produtos", { method: "POST", body: produto("Ainda grátis") });
  assert.equal(travado.res.status, 403);
  // O dono não marca o pago sozinho; quem ativa é o thelinkpays ou o suporte.
  const peloDono = await req("/api/owner/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago", ciclo: "anual" }),
  });
  assert.equal(peloDono.res.status, 403);
  const pago = await req("/api/suporte/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago", ciclo: "anual" }),
  }, { "x-facin-suporte": "suporte-teste" });
  assert.equal(pago.res.status, 200);
  assert.equal(pago.body.plano.plano, "pago");
  assert.equal(pago.body.plano.ilimitado, true);
  assert.equal(pago.body.plano.mostrarMarca, false);
  assert.equal(pago.body.plano.usuariosInclusos, 2);
  assert.match(pago.body.plano.proposta.aviso, /sem cobrança/);
  const livre = await req("/api/owner/produtos", { method: "POST", body: produto("No pago") });
  assert.equal(livre.res.status, 201);
  const outro = await req("/api/owner/produtos", { method: "POST", body: produto("Ainda no pago") });
  assert.equal(outro.res.status, 201);
  assert.ok((await req("/api/owner/plano")).body.uso > PLG.tetoProdutosGratis);
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.mostrarMarca, false);
  const relatorio = await req("/api/owner/relatorios");
  assert.equal(relatorio.res.status, 200);
  assert.equal(typeof relatorio.body.ticketMedio, "number");
  const compras = await req("/api/owner/produtos/lista-compras");
  assert.equal(compras.res.status, 200);
  assert.ok(Array.isArray(compras.body.itens));
  const periodo = await req("/api/owner/caixa/periodo");
  assert.equal(periodo.res.status, 200);
  assert.equal(typeof periodo.body.total, "number");
});

test("plg: tenant A não altera o uso nem a marca do tenant B", async () => {
  const { req, sqlite } = setup();
  encher(sqlite, "loja-a", 2);
  const a = await req("/api/owner/plano", undefined, { "x-facin-tenant": "loja-a" });
  const b = await req("/api/owner/plano", undefined, { "x-facin-tenant": "loja-b" });
  assert.equal(a.body.uso, 2);
  assert.equal(b.body.uso, 0);
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('loja-a', 'Loja A')").run();
  // Vitrine só responde para loja que existe (linha em `tenants`).
  sqlite.prepare("INSERT INTO tenants (tenant_id, nome) VALUES ('loja-b', 'Loja B')").run();
  const ativou = await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ plano: "pago" }) }, {
    "x-facin-tenant": "loja-a", "x-facin-suporte": "suporte-teste",
  });
  assert.equal(ativou.res.status, 200);
  const publicaA = await req("/api/public/loja?tenant=loja-a");
  const publicaB = await req("/api/public/loja?tenant=loja-b");
  assert.equal(publicaA.body.mostrarMarca, false);
  assert.equal(publicaB.body.mostrarMarca, true);
  assert.equal(publicaB.body.marca, "Pedido feito com o facin");
  const recursoB = await req("/api/owner/relatorios", undefined, { "x-facin-tenant": "loja-b" });
  assert.equal(recursoB.res.status, 403);
  const novoB = await req("/api/owner/produtos", { method: "POST", body: produto("Da loja B") }, { "x-facin-tenant": "loja-b" });
  assert.equal(novoB.res.status, 201);
  assert.equal((await req("/api/owner/plano", undefined, { "x-facin-tenant": "loja-a" })).body.uso, 2);
  assert.equal((await req("/api/owner/plano", undefined, { "x-facin-tenant": "loja-b" })).body.uso, 1);
});

test("plg: grátis mostra a marca e esconde relatório, hora de voltar e lista de compras", async () => {
  const { req } = setup();
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.mostrarMarca, true);
  assert.equal(loja.body.marca, "Pedido feito com o facin");
  assert.equal((await req("/api/owner/relatorios")).res.status, 403);
  assert.equal((await req("/api/owner/caixa/periodo")).res.status, 403);
  assert.equal((await req("/api/owner/produtos/lista-compras")).res.status, 403);
  assert.equal((await req("/api/retencao/retorno")).res.status, 403);
  assert.equal((await req("/api/owner/caixa")).res.status, 200);
  assert.equal((await req("/api/owner/vendas")).res.status, 200);
});
