import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { validatePixPayload } from "./core/pix.ts";
import { MAX_ITENS_PEDIDO, MAX_QTD_POR_PRODUTO } from "./lib/pedidos.ts";

// Proteções antes da venda no thelinkpays: um estranho que se cadastra nunca
// alcança os dados de outra loja, e ninguém esvazia o estoque de uma loja
// pela vitrine pública. Aqui o pedido vai SEM o token automático dos outros
// testes: cada chamada leva só o que o teste passa.

function setup(envExtra: Record<string, unknown> = {}) {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, ...envExtra };
  const req = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, env);
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  };
  return { req, sqlite };
}

type Req = ReturnType<typeof setup>["req"];

let contas = 0;
async function criarLoja(req: Req, nome: string) {
  const n = ++contas;
  const email = `dono${n}@loja.com`;
  const r = await req("POST", "/api/auth/cadastro", {
    email, senha: "senha123", nome_loja: nome,
  }, { "cf-connecting-ip": `198.51.100.${n % 250}` });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const tenant = r.body.tenant as string;
  return { tenant, email, auth: { authorization: `Bearer ${r.body.token}`, "x-facin-tenant": tenant } };
}

async function produtoDa(req: Req, tenant: string, nome = "X-Burger"): Promise<number> {
  const r = await req("GET", `/api/public/produtos?tenant=${tenant}`);
  return (r.body.produtos as { id: number; name: string }[]).find((p) => p.name === nome)!.id;
}

let ips = 0;
function pedido(produtoId: number, over: Record<string, unknown> = {}) {
  return {
    nome: "Cliente Teste", telefone: "(81) 98888-7777", tipo: "retirada", termo_aceito: true,
    forma_pagamento: "pix", itens: [{ produto_id: produtoId, quantidade: 1 }], ...over,
  };
}
const ipNovo = () => ({ "cf-connecting-ip": `203.0.113.${(++ips % 250) + 1}` });

function jwtSemAssinatura(payload: Record<string, unknown>): string {
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${b64({ alg: "none", typ: "JWT" })}.${b64(payload)}.`;
}

test("google: token forjado com o e-mail do dono não entra; sem GOOGLE_CLIENT_ID, 503", async (t) => {
  const original = globalThis.fetch;
  // O Google recusa o token forjado (tokeninfo responde 400).
  globalThis.fetch = (async () => new Response(JSON.stringify({ error: "invalid_token" }), { status: 400 })) as typeof fetch;
  t.after(() => { globalThis.fetch = original; });

  const desligado = setup();
  const semId = await desligado.req("POST", "/api/auth/google", { id_token: jwtSemAssinatura({ sub: "x", email: "a@b.com" }) });
  assert.equal(semId.status, 503);

  const { req } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarLoja(req, "Loja da Vítima");
  const r = await req("POST", "/api/auth/google", {
    id_token: jwtSemAssinatura({ sub: "x", email: vitima.email, email_verified: true }),
  });
  assert.equal(r.status, 401);
  assert.equal(r.body.token, undefined);
});

test("setup: PIN de outra loja dá 404; loja cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup();
  // Tenant sem nada: nunca cria PIN por aqui.
  const outra = await req("POST", "/api/owner/setup?tenant=loja-qualquer", { pin: "1234" });
  assert.equal(outra.status, 404);
  // Loja cadastrada (owner_auth com pin_hash vazio): sem token, nada muda.
  const vitima = await criarLoja(req, "Lanchonete Alvo");
  const antes = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as any;
  const ataque = await req("POST", `/api/owner/setup?tenant=${vitima.tenant}`, { pin: "1234" });
  assert.equal(ataque.status, 401);
  const depois = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as any;
  assert.deepEqual(depois, antes);
  const login = await req("POST", `/api/owner/login?tenant=${vitima.tenant}`, { pin: "1234" });
  assert.equal(login.status, 401);
  // O piloto também não ganha PIN depois que já existe alguma loja.
  const piloto = await req("POST", "/api/owner/setup", { pin: "1234" });
  assert.equal(piloto.status, 404);
  // Com o token da conta, o dono cria o próprio PIN uma vez.
  const dono = await req("POST", "/api/owner/setup", { pin: "4321" }, vitima.auth);
  assert.equal(dono.status, 200);
  const deNovo = await req("POST", "/api/owner/setup", { pin: "9999" }, vitima.auth);
  assert.equal(deNovo.status, 409);
});

test("guarda: sem token é 401 mesmo sem PIN, e token de uma loja não abre outra", async () => {
  const { req } = setup();
  const semPin = await req("GET", "/api/owner/resumo");
  assert.equal(semPin.status, 401);
  const settings = await req("GET", "/api/settings");
  assert.equal(settings.status, 401);
  const a = await criarLoja(req, "Loja A");
  const b = await criarLoja(req, "Loja B");
  const cruzado = await req("GET", "/api/owner/vendas", undefined, { ...a.auth, "x-facin-tenant": b.tenant });
  assert.equal(cruzado.status, 401);
  const viaQuery = await req("GET", `/api/owner/clientes?tenant=${b.tenant}`, undefined, { authorization: a.auth.authorization });
  assert.equal(viaQuery.status, 401);
});

test("limite: 5 PINs errados bloqueiam com 429, até o certo", async () => {
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1234" })).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "0000" }, { "cf-connecting-ip": `192.0.2.${i}` });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "1234" }, { "cf-connecting-ip": "192.0.2.99" });
  assert.equal(bloqueado.status, 429);
  assert.match(bloqueado.body.error, /Muitas tentativas/);
});

test("limite: senha errada 5 vezes bloqueia; cadastro tem teto por IP", async () => {
  const { req } = setup();
  const loja = await criarLoja(req, "Loja da Senha");
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/login", { email: loja.email, senha: "errada1" }, { "cf-connecting-ip": `192.0.2.${i}` });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/auth/login", { email: loja.email, senha: "senha123" });
  assert.equal(bloqueado.status, 429);
  const ip = { "cf-connecting-ip": "198.18.0.1" };
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/auth/cadastro", { email: `serie${i}@loja.com`, senha: "senha123", nome_loja: `Serie ${i}` }, ip);
    assert.equal(r.status, 201);
  }
  const sexto = await req("POST", "/api/auth/cadastro", { email: "serie6@loja.com", senha: "senha123", nome_loja: "Serie 6" }, ip);
  assert.equal(sexto.status, 429);
});

test("isolamento: produto e cliente de outra loja no corpo são recusados", async () => {
  const { req, sqlite } = setup();
  const a = await criarLoja(req, "Loja Isola A");
  const b = await criarLoja(req, "Loja Isola B");
  const produtoB = await produtoDa(req, b.tenant);
  const venda = await req("POST", "/api/owner/vendas", {
    itens: [{ produto_id: produtoB, quantidade: 1 }], forma_pagamento: "dinheiro",
  }, a.auth);
  assert.equal(venda.status, 400);
  const pedidoCruzado = await req("POST", `/api/public/pedidos?tenant=${a.tenant}`, pedido(produtoB), ipNovo());
  assert.equal(pedidoCruzado.status, 400);
  const estoqueB = sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(produtoB) as { stock: number };
  assert.equal(estoqueB.stock, 40);
  // Campanha para um cliente da loja B, criada pela loja A: não envia para ele.
  const clienteB = sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente Sigilo', '(81) 97777-0000')").run(b.tenant) as { lastInsertRowid: number };
  const msg = await req("POST", "/api/mensagens", { titulo: "Oi", mensagem: "Olá {nome}", cliente_id: Number(clienteB.lastInsertRowid) }, a.auth);
  assert.equal(msg.status, 201);
  assert.equal(msg.body.envios, 0);
});

test("isolamento: JOIN não puxa nome de produto nem de cliente de outra loja", async () => {
  const { req, sqlite } = setup();
  const a = await criarLoja(req, "Loja Join A");
  const b = await criarLoja(req, "Loja Join B");
  const produtoA = await produtoDa(req, a.tenant);
  const venda = await req("POST", "/api/owner/vendas", {
    itens: [{ produto_id: produtoA, quantidade: 1 }], forma_pagamento: "dinheiro",
  }, a.auth);
  assert.equal(venda.status, 201);
  const vendaId = venda.body.venda.id as number;
  // Linhas corrompidas (id de outra loja gravado na venda da loja A): a
  // leitura da loja A nunca mostra o nome do produto ou do cliente da loja B.
  sqlite.prepare("INSERT INTO produtos (id, tenant_id, name, price, stock) VALUES (9001, ?, 'Segredo da B', 1, 1)").run(b.tenant);
  sqlite.prepare("INSERT INTO clientes (id, tenant_id, name, phone) VALUES (9002, ?, 'Cliente da B', '(81) 96666-0000')").run(b.tenant);
  sqlite.prepare("UPDATE venda_itens SET produto_id = 9001 WHERE venda_id = ?").run(vendaId);
  sqlite.prepare("UPDATE vendas SET cliente_id = 9002 WHERE id = ?").run(vendaId);
  const detalhe = await req("GET", `/api/owner/vendas/${vendaId}`, undefined, a.auth);
  assert.equal(detalhe.status, 200);
  assert.equal(detalhe.body.itens[0].produto_name, null);
  const lista = await req("GET", "/api/owner/vendas", undefined, a.auth);
  const linha = (lista.body.vendas as any[]).find((v) => v.id === vendaId);
  assert.equal(linha.cliente_name, null);
});

test("pix: loja sem chave própria não recebe o Pix do Worker; com chave, usa a dela", async () => {
  const PIX_ENV = { FACIN_PIX_CHAVE: "piloto@facin.app", FACIN_PIX_NOME: "Piloto", FACIN_PIX_CIDADE: "Recife" };
  const { req } = setup(PIX_ENV);
  const piloto = await req("POST", "/api/public/pedidos", pedido(1), ipNovo());
  assert.equal(piloto.status, 201);
  assert.ok(piloto.body.pix_payload.includes("piloto@facin.app"));

  const loja = await criarLoja(req, "Loja Sem Pix");
  const produto = await produtoDa(req, loja.tenant);
  const vitrine = await req("GET", `/api/public/loja?tenant=${loja.tenant}`);
  assert.equal(vitrine.body.pix.configurado, false);
  const semPix = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(produto), ipNovo());
  assert.equal(semPix.status, 201);
  assert.equal(semPix.body.pix_payload, "");
  const balcao = await req("POST", "/api/owner/vendas", {
    itens: [{ produto_id: produto, quantidade: 1 }], forma_pagamento: "pix",
  }, loja.auth);
  assert.equal(balcao.status, 201);
  assert.equal(balcao.body.pix_payload, "");

  const invalida = await req("PUT", "/api/settings", { pix_chave: "não é chave" }, loja.auth);
  assert.equal(invalida.status, 400);
  const salva = await req("PUT", "/api/settings", { pix_chave: "dono@lojasempix.com", pix_nome: "Loja Sem Pix", pix_cidade: "Olinda" }, loja.auth);
  assert.equal(salva.status, 200);
  const comPix = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(produto), ipNovo());
  assert.ok(comPix.body.pix_payload.includes("dono@lojasempix.com"));
  assert.ok(!comPix.body.pix_payload.includes("piloto@facin.app"));
  assert.ok(validatePixPayload(comPix.body.pix_payload));
});

test("identificadores: vendas ao mesmo tempo na mesma loja não repetem número", async () => {
  const { req } = setup();
  const loja = await criarLoja(req, "Loja Corrida");
  const produto = await produtoDa(req, loja.tenant, "Água Mineral");
  const vendas = await Promise.all(Array.from({ length: 6 }, () => req("POST", "/api/owner/vendas", {
    itens: [{ produto_id: produto, quantidade: 1 }], forma_pagamento: "dinheiro",
  }, loja.auth)));
  for (const v of vendas) assert.equal(v.status, 201, JSON.stringify(v.body));
  const ids = new Set(vendas.map((v) => v.body.venda.identifier));
  assert.equal(ids.size, 6);
  const outra = await criarLoja(req, "Outra Corrida");
  const produtoOutra = await produtoDa(req, outra.tenant, "Água Mineral");
  const pedidos = await Promise.all(Array.from({ length: 4 }, () =>
    req("POST", `/api/public/pedidos?tenant=${outra.tenant}`, pedido(produtoOutra), ipNovo())));
  for (const p of pedidos) assert.equal(p.status, 201, JSON.stringify(p.body));
  assert.equal(new Set(pedidos.map((p) => p.body.identifier)).size, 4);
});

test("pedido público: teto de quantidade, de linhas e loja que não existe", async () => {
  const { req, sqlite } = setup();
  const demais = await req("POST", "/api/public/pedidos", pedido(12, { itens: [{ produto_id: 12, quantidade: MAX_QTD_POR_PRODUTO + 1 }] }), ipNovo());
  assert.equal(demais.status, 400);
  // Repetir o produto em várias linhas não fura o teto.
  const repetido = await req("POST", "/api/public/pedidos", pedido(12, {
    itens: [{ produto_id: 12, quantidade: MAX_QTD_POR_PRODUTO }, { produto_id: 12, quantidade: 1 }],
  }), ipNovo());
  assert.equal(repetido.status, 400);
  const linhas = await req("POST", "/api/public/pedidos", pedido(12, {
    itens: Array.from({ length: MAX_ITENS_PEDIDO + 1 }, () => ({ produto_id: 12, quantidade: 0 + 1 })),
  }), ipNovo());
  assert.equal(linhas.status, 400);
  const estoque = sqlite.prepare("SELECT stock FROM produtos WHERE id = 12 AND tenant_id = 'default'").get() as { stock: number };
  assert.equal(estoque.stock, 100);
  const fantasma = await req("POST", "/api/public/pedidos?tenant=loja-que-nao-existe", pedido(12), ipNovo());
  assert.equal(fantasma.status, 404);
  const orfaos = sqlite.prepare("SELECT COUNT(*) as n FROM clientes WHERE tenant_id = 'loja-que-nao-existe'").get() as { n: number };
  assert.equal(orfaos.n, 0);
});

test("pedido público: limite por IP e pelo total da loja (429)", async () => {
  const { req } = setup();
  const mesmoIp = { "cf-connecting-ip": "198.51.100.200" };
  for (let i = 0; i < 10; i++) {
    const r = await req("POST", "/api/public/pedidos", pedido(12), mesmoIp);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const bloqueado = await req("POST", "/api/public/pedidos", pedido(12), mesmoIp);
  assert.equal(bloqueado.status, 429);
  assert.match(bloqueado.body.error, /Muitas tentativas/);
  // Outra loja, mesmo IP: conta separada.
  const loja = await criarLoja(req, "Loja Vizinha");
  const vizinha = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(await produtoDa(req, loja.tenant, "Água Mineral")), mesmoIp);
  assert.equal(vizinha.status, 201);
  // Trocando de IP, o total da loja na hora para em 60.
  for (let i = 0; i < 50; i++) {
    const r = await req("POST", "/api/public/pedidos", pedido(12), { "cf-connecting-ip": `10.0.${i}.1` });
    assert.equal(r.status, 201, `pedido ${i}: ${JSON.stringify(r.body)}`);
  }
  const lojaCheia = await req("POST", "/api/public/pedidos", pedido(12), { "cf-connecting-ip": "10.9.9.9" });
  assert.equal(lojaCheia.status, 429);
});

test("plano: o dono não marca o pago; suporte só com o segredo", async () => {
  const { req } = setup({ FACIN_SUPORTE_TOKEN: "segredo-suporte" });
  const loja = await criarLoja(req, "Loja Plano");
  const dono = await req("POST", "/api/owner/plano", { plano: "pago" }, loja.auth);
  assert.equal(dono.status, 403);
  assert.equal((await req("GET", "/api/owner/plano", undefined, loja.auth)).body.plano, "gratis");
  const semSegredo = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" });
  assert.equal(semSegredo.status, 401);
  const inexistente = await req("POST", "/api/suporte/plano?tenant=nao-existe", { plano: "pago" }, { "x-facin-suporte": "segredo-suporte" });
  assert.equal(inexistente.status, 404);
  const ok = await req("POST", `/api/suporte/plano?tenant=${loja.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-suporte" });
  assert.equal(ok.status, 200);
  const desligado = setup();
  const r = await desligado.req("POST", "/api/suporte/plano", { plano: "pago" }, { "x-facin-suporte": "" });
  assert.equal(r.status, 503);
});

test("slug: troca uma vez, leva plano e uso junto, e não troca no plano pago", async () => {
  const { req, sqlite } = setup({ FACIN_SUPORTE_TOKEN: "segredo-suporte" });
  const loja = await criarLoja(req, "Loja Endereco");
  await req("GET", "/api/owner/plano", undefined, loja.auth);
  // Visita pública ao endereço novo antes da troca não pode travar a troca.
  await req("GET", "/api/public/loja?tenant=endereco-novo");
  const troca = await req("POST", "/api/auth/slug", { slug: "endereco-novo" }, loja.auth);
  assert.equal(troca.status, 200, JSON.stringify(troca.body));
  const plano = sqlite.prepare("SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id = ?").get(loja.tenant) as { n: number };
  assert.equal(plano.n, 0);
  const novoAuth = { authorization: `Bearer ${troca.body.token}`, "x-facin-tenant": "endereco-novo" };
  const segunda = await req("POST", "/api/auth/slug", { slug: "endereco-outro" }, novoAuth);
  assert.equal(segunda.status, 403);

  const paga = await criarLoja(req, "Loja Paga");
  await req("POST", `/api/suporte/plano?tenant=${paga.tenant}`, { plano: "pago" }, { "x-facin-suporte": "segredo-suporte" });
  const naPaga = await req("POST", "/api/auth/slug", { slug: "paga-nova" }, paga.auth);
  assert.equal(naPaga.status, 403);
});
