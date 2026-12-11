import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { bindDatabase } from "./db.ts";
import { PLG } from "./lib/plg-config.ts";
import { lerPlano, mesSaoPaulo, registrarProduto, resetPlgDdlForTests } from "./lib/plg.ts";

function setup() {
  resetPlgDdlForTests();
  const { db, sqlite } = makeTestDb();
  bindDatabase(db);
  const app = createApp();
  const env = { DB: db as never };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(headers ?? {}) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req, sqlite };
}

const produto = (nome: string) => JSON.stringify({ name: nome, price: 5, stock: 10, category: "teste" });

test("plg: mês vira em America/Sao_Paulo, não em UTC", () => {
  assert.equal(mesSaoPaulo(new Date("2026-02-01T01:30:00.000Z")), "2026-01");
  assert.equal(mesSaoPaulo(new Date("2026-02-01T04:00:00.000Z")), "2026-02");
});

test("plg: contador sobe só no cadastro do produto e uma vez por registro", async () => {
  const { req } = setup();
  const antes = await req("/api/owner/plano");
  assert.equal(antes.body.uso, 0);
  assert.equal(antes.body.plano, "gratis");
  const criado = await req("/api/owner/produtos", { method: "POST", body: produto("Pão de queijo") });
  assert.equal(criado.res.status, 201);
  const id = criado.body.produto.id as number;
  const meio = await req("/api/owner/plano");
  assert.equal(meio.body.uso, 1);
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
  assert.equal((await req("/api/owner/plano")).body.uso, 1);
  const deNovo = await registrarProduto("default", id);
  assert.equal(deNovo.novo, false);
  assert.equal(deNovo.uso, 1);
});

test("plg: virada de mês zera a contagem", async () => {
  const { req } = setup();
  const janeiro = new Date("2026-01-20T15:00:00.000Z");
  const fevereiro = new Date("2026-02-02T15:00:00.000Z");
  await registrarProduto("default", "item-janeiro", janeiro);
  assert.equal((await lerPlano("default", janeiro)).uso, 1);
  assert.equal((await lerPlano("default", fevereiro)).uso, 0);
  await registrarProduto("default", "item-janeiro", fevereiro);
  assert.equal((await lerPlano("default", fevereiro)).uso, 1);
  assert.equal((await lerPlano("default", janeiro)).uso, 1);
  const painel = await req("/api/owner/plano");
  assert.equal(painel.body.mes, mesSaoPaulo());
});

test("plg: teto abre carência sem bloquear; depois só produto novo para", async () => {
  const { req, sqlite } = setup();
  const teto = PLG.tetoProdutosGratis;
  for (let i = 0; i < teto - 1; i++) await registrarProduto("default", `pre-${i}`);
  assert.equal((await lerPlano("default")).uso, teto - 1);
  const noTeto = await req("/api/owner/produtos", { method: "POST", body: produto("Produto do teto") });
  assert.equal(noTeto.res.status, 201);
  const carencia = await req("/api/owner/plano");
  assert.equal(carencia.body.uso, teto);
  assert.equal(carencia.body.emCarencia, true);
  assert.equal(carencia.body.bloqueado, false);
  assert.ok(String(carencia.body.aviso).includes("cadastrar mais"));
  const durante = await req("/api/owner/produtos", { method: "POST", body: produto("Ainda na carência") });
  assert.equal(durante.res.status, 201);
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ? WHERE tenant_id = ?").run("2000-01-01T00:00:00.000Z", "default");
  const bloqueado = await req("/api/owner/produtos", { method: "POST", body: produto("Depois da carência") });
  assert.equal(bloqueado.res.status, 403);
  assert.match(String(bloqueado.body.error), /carência/i);
  const venda = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: 12, quantidade: 1 }], forma_pagamento: "dinheiro" }),
  });
  assert.equal(venda.res.status, 201);
  const leitura = await req("/api/owner/produtos");
  assert.equal(leitura.res.status, 200);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.res.status, 200);
  const idExistente = noTeto.body.produto.id as number;
  const edicao = await req(`/api/owner/produtos/${idExistente}`, {
    method: "PUT",
    body: JSON.stringify({ price: 7 }),
  });
  assert.equal(edicao.res.status, 200);
});

test("plg: plano pago não bloqueia e tira a marca", async () => {
  const { req, sqlite } = setup();
  for (let i = 0; i < PLG.tetoProdutosGratis; i++) await registrarProduto("default", `pago-${i}`);
  sqlite.prepare("UPDATE tenant_plano SET carencia_ate = ?, carencia_mes = ? WHERE tenant_id = ?")
    .run("2000-01-01T00:00:00.000Z", mesSaoPaulo(), "default");
  const travado = await req("/api/owner/produtos", { method: "POST", body: produto("Ainda grátis") });
  assert.equal(travado.res.status, 403);
  const pago = await req("/api/owner/plano", {
    method: "POST",
    body: JSON.stringify({ plano: "pago", ciclo: "anual" }),
  });
  assert.equal(pago.res.status, 200);
  assert.equal(pago.body.plano.plano, "pago");
  assert.equal(pago.body.plano.ilimitado, true);
  assert.equal(pago.body.plano.mostrarMarca, false);
  assert.equal(pago.body.plano.usuariosInclusos, 2);
  assert.match(pago.body.plano.proposta.aviso, /sem cobrança/);
  const livre = await req("/api/owner/produtos", { method: "POST", body: produto("No pago") });
  assert.equal(livre.res.status, 201);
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
  const { req } = setup();
  await registrarProduto("loja-a", "somente-a");
  const a = await req("/api/owner/plano", undefined, { "x-facin-tenant": "loja-a" });
  const b = await req("/api/owner/plano", undefined, { "x-facin-tenant": "loja-b" });
  assert.equal(a.body.uso, 1);
  assert.equal(b.body.uso, 0);
  await req("/api/owner/plano", { method: "POST", body: JSON.stringify({ plano: "pago" }) }, { "x-facin-tenant": "loja-a" });
  const publicaA = await req("/api/public/loja?tenant=loja-a");
  const publicaB = await req("/api/public/loja?tenant=loja-b");
  assert.equal(publicaA.body.mostrarMarca, false);
  assert.equal(publicaB.body.mostrarMarca, true);
  assert.equal(publicaB.body.marca, "Pedido feito com o facin");
  const recursoB = await req("/api/owner/relatorios", undefined, { "x-facin-tenant": "loja-b" });
  assert.equal(recursoB.res.status, 403);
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
