import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { app, env, req };
}

const PEDIDO = (over: Record<string, unknown> = {}) => JSON.stringify({
  nome: "Cliente Teste", telefone: "(81) 99999-8888",
  tipo: "retirada", termo_aceito: true, forma_pagamento: "pix",
  itens: [{ produto_id: 1, quantidade: 1 }],
  ...over,
});

test("API: seed do piloto carrega cardápio de lanchonete", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/public/produtos");
  assert.equal(res.status, 200);
  assert.equal(body.produtos.length, 15);
  const xburger = body.produtos.find((p: any) => p.name === "X-Burger");
  assert.equal(xburger.price, 18.9);
  assert.equal(xburger.category, "lanches");
  assert.ok(body.categorias.includes("bebidas"));
  const loja = await req("/api/public/loja");
  assert.equal(loja.body.pix.configurado, false);
  assert.ok(loja.body.nome);
});

test("API: pedido público cria PED-N-XXXXXX com termo e só baixa estoque quando o dono confirma", async () => {
  const { req } = setup();
  const before = await req("/api/owner/produtos");
  const stockAntes = before.body.produtos.find((p: any) => p.id === 1).stock;
  const { res, body } = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  assert.equal(res.status, 201);
  assert.match(body.identifier, /^PED-1-[2-9A-HJ-NP-Z]{6}$/);
  assert.equal(body.pedido.status, "aberto");
  assert.equal(body.pedido.total, 18.9);
  assert.equal(body.pix_payload, "");
  const naoConfirmado = await req("/api/owner/produtos");
  assert.equal(naoConfirmado.body.produtos.find((p: any) => p.id === 1).stock, stockAntes);
  const confirma = await req(`/api/owner/pedidos/${body.pedido.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "preparo" }),
  });
  assert.equal(confirma.res.status, 200);
  const after = await req("/api/owner/produtos");
  assert.equal(after.body.produtos.find((p: any) => p.id === 1).stock, stockAntes - 1);
  const meus = await req(`/api/public/meus-pedidos?telefone=(81) 99999-8888&codigo=${body.identifier}`);
  assert.equal(meus.body.pedidos.length, 1);
  assert.equal(meus.body.pedidos[0].endereco, undefined);
  assert.equal(meus.body.pedidos[0].observacoes, undefined);
  const outroTelefone = await req(`/api/public/meus-pedidos?telefone=(81) 98888-0000&codigo=${body.identifier}`);
  assert.equal(outroTelefone.body.pedidos.length, 0);
});

test("API: pedido rejeita telefone sem DDD, termo e estoque insuficiente", async () => {
  const { req } = setup();
  const noDdd = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ telefone: "99999-8888" }) });
  assert.equal(noDdd.res.status, 400);
  const noTermo = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ termo_aceito: false }) });
  assert.equal(noTermo.res.status, 400);
  const entrega = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ tipo: "entrega", endereco: "ab" }),
  });
  assert.equal(entrega.res.status, 400);
  // Acima do teto do pedido público: recusado antes de olhar o estoque.
  const tooMuch = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ itens: [{ produto_id: 1, quantidade: 999 }] }),
  });
  assert.equal(tooMuch.res.status, 400);
  // Dentro do teto, mas sem estoque (Brownie tem 20, 15 já confirmados): 409.
  const primeiro = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ itens: [{ produto_id: 15, quantidade: 15 }] }),
  });
  assert.equal(primeiro.res.status, 201);
  const confirma = await req(`/api/owner/pedidos/${primeiro.body.pedido.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "preparo" }),
  });
  assert.equal(confirma.res.status, 200);
  const semEstoque = await req("/api/public/pedidos", {
    method: "POST", body: PEDIDO({ itens: [{ produto_id: 15, quantidade: 15 }] }),
  });
  assert.equal(semEstoque.res.status, 409);
});

test("API: venda no balcão fecha com pagamento e baixa estoque", async () => {
  const { req } = setup();
  const venda = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: 9, quantidade: 2 }],
      forma_pagamento: "dinheiro",
      desconto: 1,
      cliente_nome: "Ana",
      cliente_telefone: "(81) 99911-2233",
    }),
  });
  assert.equal(venda.res.status, 201);
  assert.equal(venda.body.venda.identifier, "VND-1");
  assert.equal(venda.body.venda.total, 12.8); // 6.9*2 - 1
  assert.equal(venda.body.venda.forma_pagamento, "dinheiro");
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.body.produtos.find((p: any) => p.id === 9).stock, 78);
});

test("API: estoque nunca fica negativo na venda", async () => {
  const { req } = setup();
  const tooMuch = await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({
      itens: [{ produto_id: 1, quantidade: 999 }],
      forma_pagamento: "pix",
    }),
  });
  assert.equal(tooMuch.res.status, 409);
  assert.ok(String(tooMuch.body.error).includes("Estoque insuficiente"));
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.body.produtos.find((p: any) => p.id === 1).stock, 40);
});

test("API: cancelar pedido devolve estoque", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO({ itens: [{ produto_id: 6, quantidade: 3 }] }) });
  assert.equal(created.res.status, 201);
  await req(`/api/owner/pedidos/${created.body.pedido.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "preparo" }),
  });
  const mid = await req("/api/owner/produtos");
  assert.equal(mid.body.produtos.find((p: any) => p.id === 6).stock, 47);
  const cancel = await req(`/api/owner/pedidos/${created.body.pedido.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "cancelado" }),
  });
  assert.equal(cancel.res.status, 200);
  assert.equal(cancel.body.pedido.status, "cancelado");
  const after = await req("/api/owner/produtos");
  assert.equal(after.body.produtos.find((p: any) => p.id === 6).stock, 50);
});

test("API: filtro por tenant_id isola os dados", async () => {
  const { req } = setup();
  await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const mine = await req("/api/owner/pedidos");
  assert.equal(mine.body.pedidos.length, 1);
  const other = await req("/api/owner/pedidos", undefined, { "x-facin-tenant": "outra-loja" });
  assert.equal(other.body.pedidos.length, 0);
  const prod = await req("/api/owner/produtos", {
    method: "POST",
    body: JSON.stringify({ name: "Produto da outra", price: 10, stock: 5, category: "lanches" }),
  }, { "x-facin-tenant": "outra-loja" });
  assert.equal(prod.res.status, 201);
  const mineProd = await req("/api/public/produtos");
  assert.ok(!mineProd.body.produtos.some((p: any) => p.name === "Produto da outra"));
});

test("API: transições de status do pedido", async () => {
  const { req } = setup();
  const created = await req("/api/public/pedidos", { method: "POST", body: PEDIDO() });
  const id = created.body.pedido.id as number;
  const skip = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "entregue", forma_pagamento: "pix" }),
  });
  assert.equal(skip.res.status, 400);
  const preparo = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "preparo" }),
  });
  assert.equal(preparo.res.status, 200);
  const pronto = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "pronto" }),
  });
  assert.equal(pronto.res.status, 200);
  const noPay = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "entregue" }),
  });
  // forma_pagamento já veio do pedido (pix)
  assert.equal(noPay.res.status, 200);
  assert.equal(noPay.body.pedido.status, "entregue");
  const back = await req(`/api/owner/pedidos/${id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "pronto" }),
  });
  assert.equal(back.res.status, 400);
});

test("API: caixa do dia soma vendas e movimentos avulsos", async () => {
  const { req } = setup();
  await req("/api/owner/vendas", {
    method: "POST",
    body: JSON.stringify({ itens: [{ produto_id: 12, quantidade: 1 }], forma_pagamento: "pix" }),
  });
  const avulso = await req("/api/owner/caixa", {
    method: "POST",
    body: JSON.stringify({ tipo: "saida", valor: 10, forma_pagamento: "dinheiro", descricao: "Troco inicial" }),
  });
  assert.equal(avulso.res.status, 201);
  const caixa = await req("/api/owner/caixa");
  assert.equal(caixa.body.por_forma.pix, 3.9);
  assert.equal(caixa.body.saidas, 10);
  assert.equal(caixa.body.total, -6.1);
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.body.vendas, 1);
});

test("API: privacidade e health respondem", async () => {
  const { req } = setup();
  const { res, body } = await req("/api/health");
  assert.equal(res.status, 200);
  assert.equal(body.app, "facin-pdv");
  const priv = await req("/privacidade");
  assert.equal(priv.res.status, 200);
});

test("guarda: sem token, /api/owner/* é 401 mesmo sem PIN; públicas seguem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo", undefined, { authorization: "" });
  assert.equal(resumo.res.status, 401);
  const caixa = await req("/api/owner/caixa", undefined, { authorization: "" });
  assert.equal(caixa.res.status, 401);
  const pub = await req("/api/public/produtos");
  assert.equal(pub.res.status, 200);
  assert.equal(pub.body.produtos.length, 15);
});

test("guarda: com o token do dono, rotas do dono respondem 200", async () => {
  const { req } = setup();
  const resumo = await req("/api/owner/resumo");
  assert.equal(resumo.res.status, 200);
  const produtos = await req("/api/owner/produtos");
  assert.equal(produtos.res.status, 200);
});

test("guarda: token de conta abre a própria loja e não abre outra", async () => {
  const { req } = setup();
  const dona = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "dona@lanchonete.com", senha: "senha123", nome_loja: "Lanchonete do Bairro" }),
  });
  assert.equal(dona.res.status, 201);
  const outra = await req("/api/auth/cadastro", {
    method: "POST",
    body: JSON.stringify({ email: "outra@lanchonete.com", senha: "senha123", nome_loja: "Padaria da Esquina" }),
  });
  assert.equal(outra.res.status, 201);
  const token = dona.body.token as string;
  const tenant = dona.body.tenant as string;
  const resumo = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${token}`,
    "x-facin-tenant": tenant,
  });
  assert.equal(resumo.res.status, 200);
  const sem = await req("/api/owner/resumo", undefined, { authorization: "", "x-facin-tenant": tenant });
  assert.equal(sem.res.status, 401);
  const cruzado = await req("/api/owner/resumo", undefined, {
    authorization: `Bearer ${token}`,
    "x-facin-tenant": outra.body.tenant as string,
  });
  assert.equal(cruzado.res.status, 401);
});

test("guarda: sessão por PIN do piloto abre rota de dono", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-suporte" });
  const criado = await req("/api/owner/setup", { method: "POST", body: JSON.stringify({ pin: "123456" }) }, { "x-facin-suporte": "segredo-suporte" });
  assert.equal(criado.res.status, 200);
  const login = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "123456" }) });
  assert.equal(login.res.status, 200);
  const resumo = await req("/api/owner/resumo", undefined, { authorization: `Bearer ${login.body.token}` });
  assert.equal(resumo.res.status, 200);
  const sem = await req("/api/owner/resumo", undefined, { authorization: "" });
  assert.equal(sem.res.status, 401);
});

test("guarda: PIN e segredo do ambiente não valem mais (FACIN_OWNER_PIN/FACIN_JWT_SECRET)", async () => {
  const { req } = setup({ FACIN_OWNER_PIN: "4321", FACIN_JWT_SECRET: "segredo-de-ambiente-bem-longo" });
  const login = await req("/api/owner/login", { method: "POST", body: JSON.stringify({ pin: "4321" }) });
  assert.equal(login.res.status, 401);
  const { signOwnerToken } = await import("./core/cripto.ts");
  for (const segredo of ["segredo-de-ambiente-bem-longo", "facin:default:4321"]) {
    const forjado = await signOwnerToken(segredo, "default");
    const resumo = await req("/api/owner/resumo", undefined, { authorization: `Bearer ${forjado}` });
    assert.equal(resumo.res.status, 401);
  }
});
