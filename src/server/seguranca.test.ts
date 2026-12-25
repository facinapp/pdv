import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { validatePixPayload } from "./core/pix.ts";
import { MAX_ABERTOS_POR_TELEFONE, MAX_ITENS_PEDIDO, MAX_QTD_POR_PRODUTO } from "./lib/pedidos.ts";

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

test("pedido público: limite só por IP (contado antes, inclusive o recusado); sem teto da loja", async () => {
  const { req } = setup();
  const mesmoIp = { "cf-connecting-ip": "198.51.100.200" };
  // Pedido recusado (produto que não existe) também conta.
  const ruim = await req("POST", "/api/public/pedidos", pedido(99999), mesmoIp);
  assert.equal(ruim.status, 400);
  for (let i = 0; i < 9; i++) {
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
  const rajada = await Promise.all(Array.from({ length: 30 }, () => req("POST", "/api/public/pedidos", pedido(12), ip)));
  const aceitos = rajada.filter((r) => r.status === 201).length;
  assert.ok(aceitos <= 10, `aceitos: ${aceitos}`);
  assert.ok(rajada.filter((r) => r.status === 429).length >= 20);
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

test("acompanhar pedido: limite por IP contra varredura de códigos", async () => {
  const { req } = setup();
  const ip = { "cf-connecting-ip": "198.51.100.33" };
  for (let i = 1; i <= 10; i++) {
    const r = await req("GET", `/api/public/meus-pedidos?telefone=(81) 98888-7777&codigo=PED-${i}`, undefined, ip);
    assert.equal(r.status, 200);
  }
  const bloqueado = await req("GET", "/api/public/meus-pedidos?telefone=(81) 98888-7777&codigo=PED-11", undefined, ip);
  assert.equal(bloqueado.status, 429);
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
  const { req } = setup();
  assert.equal((await req("POST", "/api/owner/setup", { pin: "1234" })).status, 200);
  const rajada = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    req("POST", "/api/owner/login", { pin: String(5000 + i) }, { "cf-connecting-ip": `192.0.2.${i}` })));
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
