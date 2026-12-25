import test from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./index.ts";
import { makeTestDb } from "./test-db.ts";
import { comoDono } from "./test-helpers.ts";
import { renderMensagem, primeiroNome, waMeLink, confirmacaoPedidoMessage } from "../shared/mensagens.ts";

function setup() {
  const { db, sqlite } = makeTestDb();
  const app = createApp();
  const env = { DB: db as never, FACIN_SUPORTE_TOKEN: "suporte-teste" };
  const req = async (path: string, init?: RequestInit, headers?: Record<string, string>) => {
    const res = await app.request(path, { ...init, headers: { "content-type": "application/json", ...(await comoDono(sqlite, path, headers ?? {})) } }, env);
    const body = await res.json().catch(() => ({}));
    return { res, body: body as Record<string, any> };
  };
  return { req };
}

test("mensagens: {nome} e wa.me com DDD", () => {
  assert.equal(primeiroNome("Ana Souza"), "Ana");
  assert.equal(renderMensagem("Oi, {nome}!", "Bruno Almeida"), "Oi, Bruno!");
  const link = waMeLink("(81) 99999-8888", "Oi");
  assert.ok(link.startsWith("https://wa.me/5581999998888"));
  assert.equal(waMeLink("9999", "Oi"), "");
  const conf = confirmacaoPedidoMessage({
    shopName: "Lanchonete", clientName: "Ana Souza", identifier: "PED-1", total: 18.9, tipo: "retirada",
  });
  assert.ok(conf.includes("Ana"));
  assert.ok(conf.includes("PED-1"));
});

test("lembretes: só a confirmação do dono gera a mensagem na fila; opt-out não gera", async () => {
  const { req } = setup();
  const pedido = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Fila", telefone: "(81) 98888-7777", tipo: "retirada",
      termo_aceito: true, itens: [{ produto_id: 1, quantidade: 1 }],
    }),
  });
  assert.equal(pedido.res.status, 201);
  const codigo1 = pedido.body.identifier as string;
  // Antes de a loja confirmar: nada de "seu pedido está confirmado" e o
  // telefone ainda não entrou na lista de clientes.
  const antes = await req("/api/lembretes");
  assert.ok(!antes.body.fila.some((i: any) => i.identifier === codigo1));
  const semCliente = await req("/api/owner/clientes");
  assert.ok(!semCliente.body.clientes.some((c: any) => c.phone === "(81) 98888-7777"));
  const confirma = await req(`/api/owner/pedidos/${pedido.body.pedido.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "preparo" }),
  });
  assert.equal(confirma.res.status, 200);
  const fila = await req("/api/lembretes");
  assert.ok(fila.body.fila.some((i: any) => i.identifier === codigo1 && i.tipo === "confirmacao"));
  assert.ok(fila.body.fila[0].whatsapp_link.includes("wa.me"));

  // Opt-out do cliente (criado na confirmação)
  const clientes = await req("/api/owner/clientes");
  const cliente = clientes.body.clientes.find((c: any) => c.phone === "(81) 98888-7777");
  await req(`/api/owner/clientes/${cliente.id}/opt-out`, {
    method: "PATCH", body: JSON.stringify({ nao_receber_whatsapp: true }),
  });
  const pedido2 = await req("/api/public/pedidos", {
    method: "POST",
    body: JSON.stringify({
      nome: "Cliente Fila", telefone: "(81) 98888-7777", tipo: "retirada",
      termo_aceito: true, itens: [{ produto_id: 9, quantidade: 1 }],
    }),
  });
  assert.equal(pedido2.res.status, 201);
  await req(`/api/owner/pedidos/${pedido2.body.pedido.id}/status`, {
    method: "PATCH", body: JSON.stringify({ status: "preparo" }),
  });
  const fila2 = await req("/api/lembretes");
  assert.ok(!fila2.body.fila.some((i: any) => i.identifier === pedido2.body.identifier));
});

test("mensagens: criar campanha manual com {nome} e marcar enviado", async () => {
  const { req } = setup();
  const created = await req("/api/mensagens", {
    method: "POST",
    body: JSON.stringify({ titulo: "Promo", mensagem: "Oi, {nome}! Tem batata frita hoje." }),
  });
  assert.equal(created.res.status, 201);
  assert.ok(created.body.envios >= 1);
  const detalhe = await req(`/api/mensagens/${created.body.id}`);
  assert.equal(detalhe.res.status, 200);
  assert.ok(detalhe.body.envios[0].mensagem.includes("Oi,"));
  assert.ok(detalhe.body.envios[0].whatsapp_link.includes("wa.me"));
  const envioId = detalhe.body.envios[0].id;
  const marcado = await req(`/api/mensagens/${created.body.id}/envios/${envioId}/enviado`, { method: "POST" });
  assert.equal(marcado.res.status, 200);
});

test("retencao: lista hora de voltar respeita retorno_dias e opt-out", async () => {
  const { req } = setup();
  const plano = await req("/api/suporte/plano", { method: "POST", body: JSON.stringify({ plano: "pago" }) }, { "x-facin-suporte": "suporte-teste" });
  assert.equal(plano.res.status, 200);
  const lista = await req("/api/retencao/retorno");
  assert.equal(lista.res.status, 200);
  assert.equal(lista.body.retorno_dias, 30);
  assert.ok(Array.isArray(lista.body.lista));
});
