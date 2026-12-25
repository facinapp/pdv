import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { validatePixPayload } from "./core/pix.ts";
import { MAX_ABERTOS_POR_TELEFONE, MAX_ITENS_PEDIDO, MAX_QTD_POR_PRODUTO } from "./lib/pedidos.ts";
import { LIMITE_CONSULTA, LIMITE_PUBLICO } from "./core/limite.ts";

/** Segredo do suporte nos testes: o primeiro PIN do piloto só sai com ele. */
const SUPORTE_ENV = { FACIN_SUPORTE_TOKEN: "segredo-suporte" };
const SUPORTE = { "x-facin-suporte": "segredo-suporte" };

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
let fones = 0;
/** Telefone diferente a cada pedido (o teto por telefone tem teste próprio). */
const foneNovo = () => `(81) 9${String(1000 + (++fones % 9000))}-${String(1000 + (fones % 9000))}`;
function pedido(produtoId: number, over: Record<string, unknown> = {}) {
  return {
    nome: "Cliente Teste", telefone: foneNovo(), tipo: "retirada", termo_aceito: true,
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

test("setup: piloto só com o segredo do suporte; PIN de outra loja dá 404; loja cadastrada sem token não ganha PIN", async () => {
  const { req, sqlite } = setup(SUPORTE_ENV);
  // Piloto `default` sem o segredo do suporte: 404, mesmo num banco vazio.
  const anonimo = await req("POST", "/api/owner/setup", { pin: "123456" });
  assert.equal(anonimo.status, 404);
  const segredoErrado = await req("POST", "/api/owner/setup", { pin: "123456" }, { "x-facin-suporte": "chute" });
  assert.equal(segredoErrado.status, 404);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM owner_auth").get() as { n: number }).n, 0);
  // Tenant sem nada: nunca cria PIN por aqui (nem com o suporte).
  const outra = await req("POST", "/api/owner/setup?tenant=loja-qualquer", { pin: "123456" });
  assert.equal(outra.status, 404);
  assert.equal((await req("POST", "/api/owner/setup?tenant=loja-qualquer", { pin: "123456" }, SUPORTE)).status, 404);
  // Loja cadastrada (owner_auth com pin_hash vazio): sem token, nada muda.
  const vitima = await criarLoja(req, "Lanchonete Alvo");
  const antes = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as any;
  const ataque = await req("POST", `/api/owner/setup?tenant=${vitima.tenant}`, { pin: "123456" });
  assert.equal(ataque.status, 401);
  const depois = sqlite.prepare("SELECT pin_hash, jwt_secret FROM owner_auth WHERE tenant_id = ?").get(vitima.tenant) as any;
  assert.deepEqual(depois, antes);
  const login = await req("POST", `/api/owner/login?tenant=${vitima.tenant}`, { pin: "123456" });
  assert.equal(login.status, 401);
  // Com o token da conta, o dono cria o próprio PIN uma vez (6 a 8 dígitos).
  const curto = await req("POST", "/api/owner/setup", { pin: "4321" }, vitima.auth);
  assert.equal(curto.status, 400);
  const dono = await req("POST", "/api/owner/setup", { pin: "654321" }, vitima.auth);
  assert.equal(dono.status, 200);
  const deNovo = await req("POST", "/api/owner/setup", { pin: "999999" }, vitima.auth);
  assert.equal(deNovo.status, 409);
  // Piloto com o segredo do suporte: cria o primeiro PIN (6 dígitos).
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1234" }, SUPORTE)).status, 400);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, SUPORTE)).status, 200);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "777777" }, SUPORTE)).status, 409);
  assert.equal((await req("POST", "/api/owner/login", { pin: "123456" }, ipNovo())).status, 200);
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
  const { req } = setup(SUPORTE_ENV);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, SUPORTE)).status, 200);
  for (let i = 0; i < 5; i++) {
    const r = await req("POST", "/api/owner/login", { pin: "000000" }, { "cf-connecting-ip": `192.0.2.${i}` });
    assert.equal(r.status, 401);
  }
  const bloqueado = await req("POST", "/api/owner/login", { pin: "123456" }, { "cf-connecting-ip": "192.0.2.99" });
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

test("pedido público: limite só por IP, contado depois do formulário (produto recusado conta); sem teto da loja", async () => {
  const { req } = setup();
  assert.equal(LIMITE_PUBLICO.max, 30);
  const mesmoIp = { "cf-connecting-ip": "198.51.100.200" };
  // Erro de formulário (sem termo, sem DDD) NÃO conta: quem divide o IP não
  // é barrado por erro de digitação dos outros.
  for (let i = 0; i < 40; i++) {
    const r = await req("POST", "/api/public/pedidos", pedido(12, i % 2 ? { termo_aceito: false } : { telefone: "9999-8888" }), mesmoIp);
    assert.equal(r.status, 400);
  }
  // Pedido recusado por produto que não existe conta.
  const ruim = await req("POST", "/api/public/pedidos", pedido(99999), mesmoIp);
  assert.equal(ruim.status, 400);
  for (let i = 0; i < LIMITE_PUBLICO.max - 1; i++) {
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
  // Muitos IPs não travam a loja: não há teto da loja inteira (era 60/h e
  // deixava qualquer um de fora derrubar os pedidos da loja por 1 hora).
  for (let i = 0; i < 70; i++) {
    const r = await req("POST", "/api/public/pedidos", pedido(12), { "cf-connecting-ip": `10.0.${i}.1` });
    assert.equal(r.status, 201, `pedido ${i}: ${JSON.stringify(r.body)}`);
  }
  const cliente = await req("POST", "/api/public/pedidos", pedido(12), { "cf-connecting-ip": "10.9.9.9" });
  assert.equal(cliente.status, 201);
});

test("pedido público: rajada em paralelo do mesmo IP não passa do limite", async () => {
  const { req, sqlite } = setup();
  const ip = { "cf-connecting-ip": "198.51.100.77" };
  const rajada = await Promise.all(Array.from({ length: 60 }, () => req("POST", "/api/public/pedidos", pedido(12), ip)));
  const aceitos = rajada.filter((r) => r.status === 201).length;
  assert.ok(aceitos <= LIMITE_PUBLICO.max, `aceitos: ${aceitos}`);
  assert.ok(rajada.filter((r) => r.status === 429).length >= 60 - LIMITE_PUBLICO.max);
  const n = sqlite.prepare("SELECT COUNT(*) as n FROM pedidos WHERE tenant_id = 'default'").get() as { n: number };
  assert.equal(n.n, aceitos);
});

test("pedido público: não segura nem zera o estoque; só baixa quando o dono confirma", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Loja Estoque");
  const produtos = sqlite.prepare("SELECT id, stock FROM produtos WHERE tenant_id = ? ORDER BY id").all(loja.tenant) as { id: number; stock: number }[];
  const antes = produtos.reduce((t, p) => t + p.stock, 0);
  // O ataque da revisão: pedidos cheios (20 por produto, até 100 unidades)
  // de vários IPs. Antes zerava o catálogo com 7 pedidos.
  let feitos = 0;
  for (let i = 0; i < 12; i++) {
    const itens = produtos.slice((i * 5) % 15, ((i * 5) % 15) + 5).map((p) => ({ produto_id: p.id, quantidade: Math.min(20, p.stock) }));
    const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(0, { itens }), ipNovo());
    if (r.status === 201) feitos++;
  }
  assert.ok(feitos >= 10);
  const depois = (sqlite.prepare("SELECT SUM(stock) as s FROM produtos WHERE tenant_id = ?").get(loja.tenant) as { s: number }).s;
  assert.equal(depois, antes);
  // O dono confirma um: agora baixa. Cancelar devolve; cancelar um não
  // confirmado não mexe no estoque.
  const lista = await req("GET", "/api/owner/pedidos", undefined, loja.auth);
  const [p1, p2] = lista.body.pedidos as { id: number }[];
  const conf = await req("PATCH", `/api/owner/pedidos/${p1.id}/status`, { status: "preparo" }, loja.auth);
  assert.equal(conf.status, 200, JSON.stringify(conf.body));
  const itensP1 = sqlite.prepare("SELECT SUM(quantidade) as q FROM pedido_itens WHERE pedido_id = ?").get(p1.id) as { q: number };
  const aposConfirmar = (sqlite.prepare("SELECT SUM(stock) as s FROM produtos WHERE tenant_id = ?").get(loja.tenant) as { s: number }).s;
  assert.equal(aposConfirmar, antes - itensP1.q);
  await req("PATCH", `/api/owner/pedidos/${p2.id}/status`, { status: "cancelado" }, loja.auth);
  assert.equal((sqlite.prepare("SELECT SUM(stock) as s FROM produtos WHERE tenant_id = ?").get(loja.tenant) as { s: number }).s, aposConfirmar);
  await req("PATCH", `/api/owner/pedidos/${p1.id}/status`, { status: "cancelado" }, loja.auth);
  assert.equal((sqlite.prepare("SELECT SUM(stock) as s FROM produtos WHERE tenant_id = ?").get(loja.tenant) as { s: number }).s, antes);
  // Faltou estoque na confirmação: o pedido continua aberto e nada baixa.
  const agua = sqlite.prepare("SELECT id FROM produtos WHERE tenant_id = ? AND name = 'Brownie'").get(loja.tenant) as { id: number };
  const ped = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(agua.id, { itens: [{ produto_id: agua.id, quantidade: 5 }] }), ipNovo());
  assert.equal(ped.status, 201);
  sqlite.prepare("UPDATE produtos SET stock = 2 WHERE id = ?").run(agua.id);
  const falta = await req("PATCH", `/api/owner/pedidos/${ped.body.pedido.id}/status`, { status: "preparo" }, loja.auth);
  assert.equal(falta.status, 400);
  assert.match(falta.body.error, /Estoque insuficiente/);
  assert.equal((sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(agua.id) as { stock: number }).stock, 2);
  assert.equal((sqlite.prepare("SELECT status FROM pedidos WHERE id = ?").get(ped.body.pedido.id) as { status: string }).status, "aberto");
});

test("pedido público: teto de pedidos abertos por telefone", async () => {
  const { req } = setup();
  const fone = "(81) 97000-1234";
  for (let i = 0; i < MAX_ABERTOS_POR_TELEFONE; i++) {
    const r = await req("POST", "/api/public/pedidos", pedido(12, { telefone: fone }), ipNovo());
    assert.equal(r.status, 201);
  }
  const demais = await req("POST", "/api/public/pedidos", pedido(12, { telefone: fone }), ipNovo());
  assert.equal(demais.status, 429);
  assert.match(demais.body.error, /esperando a loja confirmar/);
});

test("pedido público: recusado não cria cliente; telefone de cliente não troca o nome dele", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Loja Clientes");
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Maria Real', '(81) 96000-0001')").run(loja.tenant);
  const ruim = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(999999, { telefone: "(81) 96000-0002" }), ipNovo());
  assert.equal(ruim.status, 400);
  const criados = sqlite.prepare("SELECT COUNT(*) as n FROM clientes WHERE tenant_id = ? AND phone = '(81) 96000-0002'").get(loja.tenant) as { n: number };
  assert.equal(criados.n, 0);
  const produto = await produtoDa(req, loja.tenant, "Água Mineral");
  const r = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(produto, { nome: "Impostor", telefone: "(81) 96000-0001" }), ipNovo());
  assert.equal(r.status, 201);
  const maria = sqlite.prepare("SELECT name FROM clientes WHERE tenant_id = ? AND phone = '(81) 96000-0001'").get(loja.tenant) as { name: string };
  assert.equal(maria.name, "Maria Real");
});

test("vitrine: não mostra custo, estoque mínimo nem o estoque exato", async () => {
  const { req } = setup();
  const r = await req("GET", "/api/public/produtos");
  assert.equal(r.status, 200);
  const p = r.body.produtos[0] as Record<string, unknown>;
  assert.equal(p.cost, undefined);
  assert.equal(p.estoque_minimo, undefined);
  assert.equal(p.stock, undefined);
  assert.equal(p.disponivel, true);
  const semEstoque = await req("POST", "/api/public/pedidos", pedido(15, { itens: [{ produto_id: 15, quantidade: 20 }] }), ipNovo());
  assert.equal(semEstoque.status, 201);
});

test("acompanhar pedido: limite por IP em cada loja contra varredura de códigos", async () => {
  const { req } = setup();
  assert.equal(LIMITE_CONSULTA.max, 20);
  const ip = { "cf-connecting-ip": "198.51.100.33" };
  for (let i = 1; i <= LIMITE_CONSULTA.max; i++) {
    const r = await req("GET", `/api/public/meus-pedidos?telefone=(81) 98888-7777&codigo=PED-${i}-ABCDEF`, undefined, ip);
    assert.equal(r.status, 200);
  }
  const bloqueado = await req("GET", "/api/public/meus-pedidos?telefone=(81) 98888-7777&codigo=PED-99-ABCDEF", undefined, ip);
  assert.equal(bloqueado.status, 429);
  // A chave é por loja: o mesmo IP não fica barrado em outra loja do app.
  const loja = await criarLoja(req, "Loja da Consulta");
  const outra = await req("GET", `/api/public/meus-pedidos?tenant=${loja.tenant}&telefone=(81) 98888-7777&codigo=PED-1-ABCDEF`, undefined, ip);
  assert.equal(outra.status, 200);
});

test("público: endereço sem loja dá 404 e não grava nada", async () => {
  const { req, sqlite } = setup();
  for (const rota of ["/api/public/loja", "/api/public/produtos", "/api/public/meus-pedidos?telefone=(81) 98888-7777&codigo=PED-1"]) {
    const sep = rota.includes("?") ? "&" : "?";
    const r = await req("GET", `${rota}${sep}tenant=nao-existe`);
    assert.equal(r.status, 404, rota);
  }
  const plano = sqlite.prepare("SELECT COUNT(*) as n FROM tenant_plano WHERE tenant_id = 'nao-existe'").get() as { n: number };
  assert.equal(plano.n, 0);
});

test("limite: 30 PINs errados em paralelo, no máximo 5 chegam a conferir", async () => {
  const { req } = setup(SUPORTE_ENV);
  assert.equal((await req("POST", "/api/owner/setup", { pin: "123456" }, SUPORTE)).status, 200);
  const rajada = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(500000 + i) }, { "cf-connecting-ip": `192.0.2.${i}` })));
  const conferidos = rajada.filter((r) => r.status !== 429).length;
  assert.ok(conferidos <= 5, `conferidos: ${conferidos}`);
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
  // Plano grátis solto que uma visita antiga à vitrine criou para o endereço
  // novo: é a única linha que a troca pode apagar.
  sqlite.prepare("INSERT INTO tenant_plano (tenant_id, plano, origem) VALUES ('endereco-novo', 'gratis', 'manual')").run();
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

/** Loja antiga (setup de PIN / modo piloto): acesso e dados, sem linha em `tenants`. */
function lojaOrfa(sqlite: ReturnType<typeof setup>["sqlite"], slug: string) {
  sqlite.prepare("INSERT INTO owner_auth (tenant_id, pin_hash, jwt_secret) VALUES (?, 'hash-antigo', 'segredo-antigo')").run(slug);
  sqlite.prepare("INSERT INTO clientes (tenant_id, name, phone) VALUES (?, 'Cliente Antigo', '(81) 95555-0000')").run(slug);
  sqlite.prepare("INSERT INTO produtos (tenant_id, name, price, stock) VALUES (?, 'Produto Antigo', 5, 7)").run(slug);
  const contar = () => ["owner_auth", "clientes", "produtos"].map((t) =>
    (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = ?`).get(slug) as { n: number }).n);
  return contar;
}

test("slug: loja antiga sem linha em tenants não é apagada nem tomada pela troca (409)", async () => {
  const { req, sqlite } = setup();
  const contar = lojaOrfa(sqlite, "loja-antiga");
  const novo = await criarLoja(req, "Loja Nova");
  const troca = await req("POST", "/api/auth/slug", { slug: "loja-antiga" }, novo.auth);
  assert.equal(troca.status, 409);
  assert.deepEqual(contar(), [1, 1, 1]);
  const segredo = sqlite.prepare("SELECT jwt_secret FROM owner_auth WHERE tenant_id = 'loja-antiga'").get() as { jwt_secret: string };
  assert.equal(segredo.jwt_secret, "segredo-antigo");
  // Endereço com qualquer dado (ex.: só vendas) também é recusado.
  sqlite.prepare("INSERT INTO vendas (tenant_id, identifier, total) VALUES ('so-vendas', 'VND-900', 1)").run();
  const soVendas = await req("POST", "/api/auth/slug", { slug: "so-vendas" }, novo.auth);
  assert.equal(soVendas.status, 409);
  assert.equal((sqlite.prepare("SELECT COUNT(*) as n FROM vendas WHERE tenant_id = 'so-vendas'").get() as { n: number }).n, 1);
});

test("cadastro: nome de loja antiga não recebe o endereço nem o segredo dela", async () => {
  const { req, sqlite } = setup();
  const contar = lojaOrfa(sqlite, "loja-antiga");
  const r = await req("POST", "/api/auth/cadastro", { email: "novo@loja.com", senha: "senha123", nome_loja: "Loja Antiga" }, ipNovo());
  assert.equal(r.status, 201);
  assert.notEqual(r.body.tenant, "loja-antiga");
  assert.deepEqual(contar(), [1, 1, 1]);
  // O token novo não abre a loja antiga.
  const tentativa = await req("GET", "/api/owner/clientes", undefined, {
    authorization: `Bearer ${r.body.token}`, "x-facin-tenant": "loja-antiga",
  });
  assert.equal(tentativa.status, 401);
});

test("google: e-mail cadastrado com senha não entra nem liga pelo Google (409)", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  // O atacante cadastra o e-mail da vítima com a própria senha.
  const atacante = await criarLoja(req, "Loja do Atacante");
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: atacante.email, sub: "sub-da-vitima", name: "Vítima",
  }), { status: 200 })) as typeof fetch;
  const r = await req("POST", "/api/auth/google", { id_token: "token-valido" }, ipNovo());
  assert.equal(r.status, 409);
  assert.equal(r.body.token, undefined);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = ?").get(atacante.email) as { google_sub: string };
  assert.equal(conta.google_sub, "");
  // Conta criada pelo Google entra de novo pelo google_sub.
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), email: "so-google@loja.com", sub: "sub-google", name: "Loja Google",
  }), { status: 200 })) as typeof fetch;
  const primeira = await req("POST", "/api/auth/google", { id_token: "token-valido" }, ipNovo());
  assert.equal(primeira.status, 201);
  const segunda = await req("POST", "/api/auth/google", { id_token: "token-valido" }, ipNovo());
  assert.equal(segunda.status, 200);
  assert.equal(segunda.body.tenant, primeira.body.tenant);
});

test("health: diz se a migração de segurança está no banco", async () => {
  const { req, sqlite } = setup();
  assert.equal((await req("GET", "/api/health")).body.migracao_seguranca, true);
  sqlite.exec("DROP TABLE tentativas_login");
  assert.equal((await req("GET", "/api/health")).body.migracao_seguranca, false);
});

/* ---------- Rodada 3 (segunda revisão independente) ---------- */

function googleDevolve(claims: Record<string, unknown>) {
  globalThis.fetch = (async () => new Response(JSON.stringify({
    aud: "cliente.apps.googleusercontent.com", iss: "https://accounts.google.com", email_verified: "true",
    exp: String(Math.floor(Date.now() / 1000) + 600), name: "Alguém", ...claims,
  }), { status: 200 })) as typeof fetch;
}

test("google: google_sub plantado na conta da vítima não entra com o Google verdadeiro do atacante (409)", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  const vitima = await criarLoja(req, "Loja Plantada");
  // O código antigo gravava o `sub` de um token sem assinatura em qualquer conta.
  sqlite.prepare("UPDATE tenant_contas SET google_sub = 'sub-do-atacante' WHERE email = ?").run(vitima.email);
  googleDevolve({ email: "atacante@mal.com", sub: "sub-do-atacante" });
  const r = await req("POST", "/api/auth/google", { id_token: "token-verdadeiro-do-atacante" }, ipNovo());
  assert.equal(r.status, 409);
  assert.equal(r.body.token, undefined);
  // E-mail igual (maiúsculas não importam): entra.
  googleDevolve({ email: vitima.email.toUpperCase(), sub: "sub-do-atacante" });
  const dona = await req("POST", "/api/auth/google", { id_token: "token" }, ipNovo());
  assert.equal(dona.status, 200);
  assert.equal(dona.body.tenant, vitima.tenant);
});

test("google: conta só Google com o google_sub zerado no deploy liga de novo pelo e-mail confirmado", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { req, sqlite } = setup({ GOOGLE_CLIENT_ID: "cliente.apps.googleusercontent.com" });
  googleDevolve({ email: "so-google@loja.com", sub: "sub-real" });
  const primeira = await req("POST", "/api/auth/google", { id_token: "t" }, ipNovo());
  assert.equal(primeira.status, 201);
  sqlite.exec("UPDATE tenant_contas SET google_sub = ''");
  const volta = await req("POST", "/api/auth/google", { id_token: "t" }, ipNovo());
  assert.equal(volta.status, 200);
  assert.equal(volta.body.tenant, primeira.body.tenant);
  const conta = sqlite.prepare("SELECT google_sub FROM tenant_contas WHERE email = 'so-google@loja.com'").get() as { google_sub: string };
  assert.equal(conta.google_sub, "sub-real");
});

test("PIN: trocar pede o PIN atual ou a senha; token sozinho não troca; tokens antigos caem", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Loja do PIN");
  assert.equal((await req("POST", "/api/owner/setup", { pin: "112233" }, loja.auth)).status, 200);
  // Só o token (roubado): não troca nem com setup nem com /pin.
  assert.equal((await req("POST", "/api/owner/setup", { pin: "999999" }, loja.auth)).status, 409);
  const semPin = await req("POST", "/api/owner/pin", { novo: "999999" }, { ...loja.auth, ...ipNovo() });
  assert.equal(semPin.status, 401);
  const errado = await req("POST", "/api/owner/pin", { atual: "000000", novo: "999999" }, { ...loja.auth, ...ipNovo() });
  assert.equal(errado.status, 401);
  const senhaErrada = await req("POST", "/api/owner/pin", { senha: "chute123", novo: "999999" }, { ...loja.auth, ...ipNovo() });
  assert.equal(senhaErrada.status, 401);
  // PIN novo de 4 dígitos não vale.
  assert.equal((await req("POST", "/api/owner/pin", { atual: "112233", novo: "4444" }, { ...loja.auth, ...ipNovo() })).status, 400);
  const ok = await req("POST", "/api/owner/pin", { atual: "112233", novo: "445566" }, { ...loja.auth, ...ipNovo() });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  // O token antigo deixa de valer; o novo vale.
  assert.equal((await req("GET", "/api/owner/resumo", undefined, loja.auth)).status, 401);
  const novoAuth = { authorization: `Bearer ${ok.body.token}`, "x-facin-tenant": loja.tenant };
  assert.equal((await req("GET", "/api/owner/resumo", undefined, novoAuth)).status, 200);
  // Pela senha da conta também troca.
  const pelaSenha = await req("POST", "/api/owner/pin", { senha: "senha123", novo: "778899" }, { ...novoAuth, ...ipNovo() });
  assert.equal(pelaSenha.status, 200);
  assert.equal((await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "778899" }, ipNovo())).status, 200);
  // PIN antigo de 4 dígitos (de antes) continua entrando.
  const { hashPin } = await import("./core/cripto.ts");
  sqlite.prepare("UPDATE owner_auth SET pin_hash = ? WHERE tenant_id = ?").run(await hashPin("4321"), loja.tenant);
  assert.equal((await req("POST", `/api/owner/login?tenant=${loja.tenant}`, { pin: "4321" }, ipNovo())).status, 200);
});

test("código do pedido: final aleatório; quem sabe o telefone e o próprio código não acha o do vizinho; código antigo recusado", async () => {
  const { req, sqlite } = setup();
  const telefone = "(81) 97777-1234";
  const meu = await req("POST", "/api/public/pedidos", pedido(12, { telefone }), ipNovo());
  const vizinho = await req("POST", "/api/public/pedidos", pedido(12, { telefone }), ipNovo());
  assert.match(meu.body.identifier, /^PED-\d+-[2-9A-HJ-NP-Z]{6}$/);
  const [, nMeu] = (meu.body.identifier as string).split("-");
  const [, nViz, sufixoViz] = (vizinho.body.identifier as string).split("-");
  assert.equal(Number(nViz), Number(nMeu) + 1);
  // Chuta o número seguinte com finais quaisquer: nada (o limite corta antes).
  const ip = ipNovo();
  let achou = 0;
  for (const chute of ["AAAAAA", "222222", (meu.body.identifier as string).split("-")[2]]) {
    const r = await req("GET", `/api/public/meus-pedidos?telefone=${telefone}&codigo=PED-${nViz}-${chute}`, undefined, ip);
    if (chute !== sufixoViz) achou += (r.body.pedidos ?? []).length;
  }
  assert.equal(achou, 0);
  // Só o número (formato antigo): recusado com o aviso de falar com a loja.
  sqlite.prepare("UPDATE pedidos SET identifier = 'PED-777' WHERE identifier = ?").run(vizinho.body.identifier);
  const antigo = await req("GET", `/api/public/meus-pedidos?telefone=${telefone}&codigo=PED-777`, undefined, ipNovo());
  assert.equal(antigo.status, 400);
  assert.match(antigo.body.error, /Fale com a loja/);
  assert.equal(antigo.body.pedidos, undefined);
  // O próprio código novo continua funcionando.
  const proprio = await req("GET", `/api/public/meus-pedidos?telefone=${telefone}&codigo=${meu.body.identifier}`, undefined, ipNovo());
  assert.equal(proprio.body.pedidos.length, 1);
});

test("slug: o endereço antigo fica reservado; cadastro e outra troca não pegam; a vitrine nele dá 404 e não grava", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Padaria Boa");
  assert.equal(loja.tenant, "padaria-boa");
  const troca = await req("POST", "/api/auth/slug", { slug: "padaria-nova" }, loja.auth);
  assert.equal(troca.status, 200);
  // Cadastro com o mesmo nome não recebe o endereço antigo.
  const r = await req("POST", "/api/auth/cadastro", { email: "outro@padaria.com", senha: "senha123", nome_loja: "Padaria Boa" }, ipNovo());
  assert.equal(r.status, 201);
  assert.notEqual(r.body.tenant, "padaria-boa");
  // Outra loja não troca para ele.
  const outra = await criarLoja(req, "Outra Padaria");
  const toma = await req("POST", "/api/auth/slug", { slug: "padaria-boa" }, outra.auth);
  assert.equal(toma.status, 409);
  // Vitrine e pedido no endereço antigo: 404, nada gravado.
  assert.equal((await req("GET", "/api/public/loja?tenant=padaria-boa")).status, 404);
  const p = await req("POST", "/api/public/pedidos?tenant=padaria-boa", pedido(1), ipNovo());
  assert.equal(p.status, 404);
  for (const t of ["pedidos", "clientes", "tenant_plano", "owner_auth", "configuracoes"]) {
    const n = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = 'padaria-boa'`).get() as { n: number }).n;
    assert.equal(n, 0, t);
  }
});

test("slug: duas trocas ao mesmo tempo não partem a loja em duas", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Loja Corrida");
  const [a, b] = await Promise.all([
    req("POST", "/api/auth/slug", { slug: "corrida-a" }, loja.auth),
    req("POST", "/api/auth/slug", { slug: "corrida-b" }, loja.auth),
  ]);
  const ok = [a, b].filter((r) => r.status === 200);
  assert.equal(ok.length, 1, `${a.status} ${b.status}`);
  const ficou = ok[0].body.tenant as string;
  const outro = ficou === "corrida-a" ? "corrida-b" : "corrida-a";
  for (const t of ["tenants", "produtos", "owner_auth", "tenant_contas", "configuracoes"]) {
    const n = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = ?`).get(outro) as { n: number }).n;
    assert.equal(n, 0, `${t} em ${outro}`);
    const antigo = (sqlite.prepare(`SELECT COUNT(*) as n FROM ${t} WHERE tenant_id = ?`).get(loja.tenant) as { n: number }).n;
    assert.equal(antigo, 0, `${t} no endereço antigo`);
  }
});

test("confirmar pedido: sem a coluna da migração não baixa o estoque (cliques repetidos)", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Loja Sem Migração");
  const produto = await produtoDa(req, loja.tenant);
  const feito = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(produto, { itens: [{ produto_id: produto, quantidade: 2 }] }), ipNovo());
  assert.equal(feito.status, 201);
  const estoque = () => (sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(produto) as { stock: number }).stock;
  const antes = estoque();
  sqlite.exec("ALTER TABLE pedidos DROP COLUMN estoque_baixado");
  for (let i = 0; i < 3; i++) {
    const r = await req("PATCH", `/api/owner/pedidos/${feito.body.pedido.id}/status`, { status: "preparo" }, loja.auth);
    assert.notEqual(r.status, 200);
  }
  assert.equal(estoque(), antes);
});

test("confirmar pedido: em paralelo, e confirmar x cancelar, baixam/devolvem uma vez só", async () => {
  const { req, sqlite } = setup();
  const loja = await criarLoja(req, "Loja Paralela");
  const produto = await produtoDa(req, loja.tenant);
  const estoque = () => (sqlite.prepare("SELECT stock FROM produtos WHERE id = ?").get(produto) as { stock: number }).stock;
  const antes = estoque();
  const feito = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(produto, { itens: [{ produto_id: produto, quantidade: 2 }] }), ipNovo());
  const id = feito.body.pedido.id;
  const rajada = await Promise.all(Array.from({ length: 10 }, () =>
    req("PATCH", `/api/owner/pedidos/${id}/status`, { status: "preparo" }, loja.auth)));
  assert.equal(rajada.filter((r) => r.status === 200).length, 1);
  assert.equal(estoque(), antes - 2);
  const outro = await req("POST", `/api/public/pedidos?tenant=${loja.tenant}`, pedido(produto, { itens: [{ produto_id: produto, quantidade: 3 }] }), ipNovo());
  await Promise.all([
    req("PATCH", `/api/owner/pedidos/${outro.body.pedido.id}/status`, { status: "preparo" }, loja.auth),
    req("PATCH", `/api/owner/pedidos/${outro.body.pedido.id}/status`, { status: "cancelado" }, loja.auth),
  ]);
  const final = sqlite.prepare("SELECT status, estoque_baixado FROM pedidos WHERE id = ?").get(outro.body.pedido.id) as { status: string; estoque_baixado: number };
  const esperado = final.status === "preparo" ? antes - 5 : antes - 2;
  assert.equal(estoque(), esperado, JSON.stringify(final));
  assert.notEqual(final.estoque_baixado, 2);
});

test("pedido público: produto inexistente no fim não revela o estoque dos anteriores", async () => {
  const { req, sqlite } = setup();
  await req("GET", "/api/public/produtos"); // o seed do piloto roda no 1º pedido
  sqlite.prepare("UPDATE produtos SET stock = 7 WHERE id = 12 AND tenant_id = 'default'").run();
  const respostas = new Set<number>();
  for (const qtd of [3, 7, 8, 15]) {
    const r = await req("POST", "/api/public/pedidos", pedido(12, {
      itens: [{ produto_id: 12, quantidade: qtd }, { produto_id: 999999, quantidade: 1 }],
    }), ipNovo());
    respostas.add(r.status);
  }
  assert.deepEqual([...respostas], [400]);
});

test("pedido público: teto de abertos por telefone vale com pedidos em paralelo", async () => {
  const { req, sqlite } = setup();
  const telefone = "(81) 96666-1212";
  const rajada = await Promise.all(Array.from({ length: 12 }, () =>
    req("POST", "/api/public/pedidos", pedido(12, { telefone }), ipNovo())));
  const aceitos = rajada.filter((r) => r.status === 201).length;
  assert.ok(aceitos <= MAX_ABERTOS_POR_TELEFONE, `aceitos: ${aceitos}`);
  const n = (sqlite.prepare("SELECT COUNT(*) as n FROM pedidos WHERE cliente_telefone = ?").get(telefone) as { n: number }).n;
  assert.equal(n, aceitos);
});
