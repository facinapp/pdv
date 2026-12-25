/**
 * Rotas do dono — PIN, PDV, pedidos, produtos, clientes, caixa.
 *
 * O PIN (setup/login/status) é público por necessidade; o resto passa
 * pela guarda do index.ts e exige o token do dono do próprio tenant.
 * O login por PIN tem limite de tentativas por tenant e por IP.
 */
import { Hono } from "hono";
import { get, query, run } from "../db.ts";
import { tenantId } from "../lib/tenancy.ts";
import {
  requireOwner, requireOwnerStrict, setupOwnerPin, loginOwnerPin,
  ownerHasPin, criarPinDaConta, trocarPin,
} from "../lib/auth.ts";
import { pedidoDoSuporte } from "./plano.ts";
import {
  LIMITE_CONTA, LIMITE_IP, ipDoPedido, tentar, limparTentativas, mensagemBloqueio,
} from "../core/limite.ts";
import { getSettings, nomeExibido, pixDaLoja } from "../lib/settings.ts";
import { autorizarNovoProduto, registrarProduto } from "../lib/plg.ts";
import { criarVenda, cancelarVenda } from "../lib/vendas.ts";
import { atualizarStatusPedido, getPedido, listPedidos, PEDIDOS_POR_PAGINA } from "../lib/pedidos.ts";
import { caixaDoDia, registrarMovimento, resumoDoDia } from "../lib/caixa.ts";
import { produtosEstoqueBaixo } from "../lib/estoque.ts";
import { carregarPedidoFila, gerarFilaParaPedido, cancelarFilaPendente } from "../lib/lembretes.ts";
import { buildPixPayload } from "../core/pix.ts";
import { ensureSeeded } from "../seed.ts";
import { formatPhoneBR, isValidPhoneBR } from "../../shared/format.ts";

export const ownerRoutes = new Hono();

function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

async function guard(c: Parameters<typeof requireOwner>[0]) {
  return (await requireOwner(c)) !== null;
}

/* ---------- PIN ---------- */

// Sem token, o setup só cria o primeiro PIN do piloto (`default`), e só
// com o segredo do suporte (x-facin-suporte): sem ele, 404. Uma loja
// cadastrada só cria o PIN já logada na conta; trocar é /api/owner/pin.
ownerRoutes.post("/api/owner/setup", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const pin = String(body?.pin ?? "");
  if (await requireOwner(c as never)) {
    const result = await criarPinDaConta(tenant, pin);
    if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
    return c.json({ ok: true });
  }
  const suporte = pedidoDoSuporte(c);
  if (!suporte && tenant === "default") {
    return c.json({ error: "Loja não encontrada. Para criar a sua, faça o cadastro com e-mail e senha." }, 404);
  }
  if (await ownerHasPin(c, tenant)) {
    return c.json({ error: "PIN já criado para esta loja — entre com o PIN." }, 409);
  }
  if (!suporte) {
    const existe = await get<{ tenant_id: string }>("SELECT tenant_id FROM owner_auth WHERE tenant_id = ?", [tenant]);
    if (existe) return c.json({ error: "Entre com a conta da loja para criar o PIN." }, 401);
  }
  const result = await setupOwnerPin(c, tenant, pin, suporte);
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  return c.json({ ok: true });
});

// Trocar (ou criar) o PIN logado: com PIN já criado, pede o PIN atual ou a
// senha da conta. Conta as tentativas como o login (PIN de 6 a 8 dígitos).
// Devolve um token novo: os tokens antigos deixam de valer.
ownerRoutes.post("/api/owner/pin", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { atual?: string; senha?: string; novo?: string } | null;
  const chaveConta = `pin:${tenant}`;
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await trocarPin(tenant, {
    atual: body?.atual ? String(body.atual) : undefined,
    senha: body?.senha ? String(body.senha) : undefined,
    novo: String(body?.novo ?? ""),
  });
  if (!result.ok) return c.json({ error: result.error }, result.status ?? 400);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.post("/api/owner/login", async (c) => {
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { pin?: string } | null;
  const chaveConta = `pin:${tenant}`;
  // Conta ANTES de conferir o PIN, numa instrução só (core `tentar`): uma
  // rajada de PINs em paralelo não passa do limite. Bloqueio seguido dobra.
  const espera = await tentar([[chaveConta, LIMITE_CONTA], [`ip:${ipDoPedido(c)}`, LIMITE_IP]]);
  if (espera > 0) return c.json({ error: mensagemBloqueio(espera) }, 429);
  const result = await loginOwnerPin(c, tenant, String(body?.pin ?? ""));
  if (!result.ok) return c.json({ error: result.error }, 401);
  await limparTentativas(chaveConta);
  return c.json({ ok: true, token: result.token, tenant });
});

ownerRoutes.get("/api/owner/status", async (c) => {
  const tenant = tenantId(c);
  const hasPin = await ownerHasPin(c, tenant);
  return c.json({ tenant, hasPin });
});

ownerRoutes.get("/api/owner/me", async (c) => {
  const owner = await requireOwnerStrict(c as never);
  if (!owner) return c.json({ error: "Login necessário." }, 401);
  return c.json({ tenant: owner.tenant, iss: owner.iss ?? null });
});

/* ---------- Resumo e caixa ---------- */

ownerRoutes.get("/api/owner/resumo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  const resumo = await resumoDoDia(tenant, data);
  return c.json({
    ...resumo,
    shopName: await nomeExibido(tenant, c.env?.FACIN_SHOP_NAME),
  });
});

ownerRoutes.get("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const data = c.req.query("data") ?? todayISO();
  return c.json(await caixaDoDia(tenant, data));
});

ownerRoutes.post("/api/owner/caixa", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    tipo?: string; valor?: number; forma_pagamento?: string; descricao?: string; data?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await registrarMovimento(tenant, {
    data: body.data ?? todayISO(),
    tipo: body.tipo === "saida" ? "saida" : "entrada",
    valor: Number(body.valor ?? 0),
    forma_pagamento: String(body.forma_pagamento ?? "dinheiro"),
    descricao: String(body.descricao ?? ""),
  });
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, id: result.id }, 201);
});

/* ---------- Vendas (PDV) ---------- */

ownerRoutes.get("/api/owner/vendas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const data = c.req.query("data");
  let rows;
  if (data) {
    rows = await query(
      `SELECT v.*, c.name as cliente_name, c.phone as cliente_phone
       FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id AND c.tenant_id = v.tenant_id
       WHERE v.tenant_id = ? AND substr(v.created_at, 1, 10) = ?
       ORDER BY v.created_at DESC`,
      [tenant, data],
    );
  } else {
    rows = await query(
      `SELECT v.*, c.name as cliente_name, c.phone as cliente_phone
       FROM vendas v LEFT JOIN clientes c ON c.id = v.cliente_id AND c.tenant_id = v.tenant_id
       WHERE v.tenant_id = ? ORDER BY v.created_at DESC LIMIT 200`,
      [tenant],
    );
  }
  return c.json({ vendas: rows });
});

ownerRoutes.get("/api/owner/vendas/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const venda = await get("SELECT * FROM vendas WHERE id = ? AND tenant_id = ?", [Number(c.req.param("id")), tenant]);
  if (!venda) return c.json({ error: "Venda não encontrada." }, 404);
  const itens = await query(
    `SELECT vi.*, p.name as produto_name FROM venda_itens vi
     LEFT JOIN produtos p ON p.id = vi.produto_id AND p.tenant_id = vi.tenant_id
     WHERE vi.tenant_id = ? AND vi.venda_id = ?`,
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ ...venda, itens });
});

ownerRoutes.post("/api/owner/vendas", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as {
    itens?: { produto_id: number; quantidade: number }[];
    desconto?: number; forma_pagamento?: string;
    cliente_nome?: string; cliente_telefone?: string; observacoes?: string;
  } | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  const result = await criarVenda({
    tenant,
    itens: body.itens ?? [],
    desconto: body.desconto,
    forma_pagamento: body.forma_pagamento ?? "",
    cliente_nome: body.cliente_nome,
    cliente_telefone: body.cliente_telefone,
    observacoes: body.observacoes,
  });
  if (!result.ok) return c.json({ error: result.error }, (result.status ?? 400) as 400);

  // Pix da própria loja (Ajustes). FACIN_PIX_* do Worker só vale no piloto.
  const env = c.env as Record<string, unknown> | undefined;
  const pix = pixDaLoja(await getSettings(tenant), tenant, env, await nomeExibido(tenant, env?.FACIN_SHOP_NAME));
  let pixPayload = "";
  if (pix && body.forma_pagamento === "pix") {
    pixPayload = buildPixPayload({
      chave: pix.chave,
      nome: pix.nome,
      cidade: pix.cidade,
      valor: Number((result.venda as { total: number }).total),
      txid: String((result.venda as { identifier: string }).identifier),
    });
  }
  return c.json({ ok: true, venda: result.venda, itens: result.itens, pix_payload: pixPayload }, 201);
});

ownerRoutes.post("/api/owner/vendas/:id/cancelar", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const result = await cancelarVenda(tenant, Number(c.req.param("id")));
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true });
});

/* ---------- Pedidos ---------- */

ownerRoutes.get("/api/owner/pedidos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const status = c.req.query("status");
  const antes = Number(c.req.query("antes") ?? 0);
  const pedidos = await listPedidos(tenant, status || undefined, antes);
  return c.json({ pedidos, mais: pedidos.length === PEDIDOS_POR_PAGINA });
});

ownerRoutes.get("/api/owner/pedidos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const pedido = await getPedido(tenant, Number(c.req.param("id")));
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  const itens = await query(
    "SELECT * FROM pedido_itens WHERE tenant_id = ? AND pedido_id = ?",
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ ...pedido, itens });
});

ownerRoutes.patch("/api/owner/pedidos/:id/status", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { status?: string; forma_pagamento?: string } | null;
  const result = await atualizarStatusPedido(tenant, Number(c.req.param("id")), String(body?.status ?? ""), {
    forma_pagamento: body?.forma_pagamento,
  });
  if (!result.ok) return c.json({ error: result.error }, 400);
  if (body?.status === "cancelado") await cancelarFilaPendente(tenant, Number(c.req.param("id")));
  // A mensagem "seu pedido está confirmado" só vai para a fila quando o
  // dono confirma (o pedido da vitrine não gera mensagem sozinho).
  if (body?.status === "preparo") {
    const apt = await carregarPedidoFila(tenant, Number(c.req.param("id")));
    if (apt) await gerarFilaParaPedido(tenant, await nomeExibido(tenant, c.env?.FACIN_SHOP_NAME), apt);
  }
  return c.json({ ok: true, pedido: result.pedido });
});

ownerRoutes.post("/api/owner/pedidos/:id/pix-confirmado", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const pedido = await getPedido(tenant, Number(c.req.param("id")));
  if (!pedido) return c.json({ error: "Pedido não encontrado." }, 404);
  await run(
    "UPDATE pedidos SET pix_confirmado = 1, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true });
});

/* ---------- Produtos ---------- */

ownerRoutes.get("/api/owner/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const produtos = await query(
    "SELECT * FROM produtos WHERE tenant_id = ? ORDER BY category, name",
    [tenant],
  );
  return c.json({ produtos });
});

ownerRoutes.get("/api/owner/produtos/estoque-baixo", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  return c.json({ produtos: await produtosEstoqueBaixo(tenant) });
});

ownerRoutes.post("/api/owner/produtos", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body.name !== "string" || !body.name.trim()) {
    return c.json({ error: "Informe o nome do produto." }, 400);
  }
  const price = Number(body.price ?? 0);
  if (!Number.isFinite(price) || price < 0) return c.json({ error: "Preço inválido." }, 400);
  const liberado = await autorizarNovoProduto(tenant);
  if (!liberado.ok) return c.json({ error: liberado.error }, 403);
  const stock = Math.max(0, Math.floor(Number(body.stock ?? 0)));
  const res = await run(
    `INSERT INTO produtos (tenant_id, name, description, category, price, cost, stock, estoque_minimo, ativo)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      tenant,
      String(body.name).trim().slice(0, 120),
      String(body.description ?? "").slice(0, 300),
      String(body.category ?? "geral").slice(0, 40),
      price,
      Number(body.cost ?? 0) || 0,
      stock,
      Math.max(0, Math.floor(Number(body.estoque_minimo ?? 5))),
    ],
  );
  const produtoId = Number(res.lastInsertRowid);
  await registrarProduto(tenant, produtoId);
  const produto = await get("SELECT * FROM produtos WHERE id = ? AND tenant_id = ?", [produtoId, tenant]);
  return c.json({ ok: true, produto }, 201);
});

ownerRoutes.put("/api/owner/produtos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const existing = await get("SELECT id FROM produtos WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!existing) return c.json({ error: "Produto não encontrado." }, 404);
  const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return c.json({ error: "Dados inválidos." }, 400);
  if (body.price !== undefined && (typeof body.price !== "number" || !Number.isFinite(body.price) || body.price < 0)) {
    return c.json({ error: "Preço inválido." }, 400);
  }
  if (body.cost !== undefined && (typeof body.cost !== "number" || !Number.isFinite(body.cost) || body.cost < 0)) {
    return c.json({ error: "Custo inválido." }, 400);
  }
  const current = await get<Record<string, unknown>>("SELECT * FROM produtos WHERE id = ? AND tenant_id = ?", [id, tenant]);
  await run(
    `UPDATE produtos SET name = ?, description = ?, category = ?, price = ?, cost = ?, stock = ?,
     estoque_minimo = ?, ativo = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`,
    [
      typeof body.name === "string" ? body.name.slice(0, 120) : current?.name,
      typeof body.description === "string" ? body.description.slice(0, 300) : current?.description,
      typeof body.category === "string" ? body.category.slice(0, 40) : current?.category,
      typeof body.price === "number" ? body.price : current?.price,
      typeof body.cost === "number" ? body.cost : current?.cost,
      typeof body.stock === "number" ? Math.max(0, Math.floor(body.stock)) : current?.stock,
      typeof body.estoque_minimo === "number" ? Math.max(0, Math.floor(body.estoque_minimo)) : current?.estoque_minimo,
      typeof body.ativo === "boolean" ? (body.ativo ? 1 : 0) : current?.ativo,
      id, tenant,
    ],
  );
  const produto = await get("SELECT * FROM produtos WHERE id = ? AND tenant_id = ?", [id, tenant]);
  return c.json({ ok: true, produto });
});

ownerRoutes.delete("/api/owner/produtos/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const id = Number(c.req.param("id"));
  const existing = await get("SELECT id FROM produtos WHERE id = ? AND tenant_id = ?", [id, tenant]);
  if (!existing) return c.json({ error: "Produto não encontrado." }, 404);
  await run("DELETE FROM produtos WHERE id = ? AND tenant_id = ?", [id, tenant]);
  return c.json({ ok: true });
});

/* ---------- Clientes ---------- */

ownerRoutes.get("/api/owner/clientes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  await ensureSeeded();
  const tenant = tenantId(c);
  const clientes = await query(
    "SELECT * FROM clientes WHERE tenant_id = ? ORDER BY name",
    [tenant],
  );
  return c.json({ clientes });
});

ownerRoutes.get("/api/owner/clientes/:id", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const cliente = await get("SELECT * FROM clientes WHERE id = ? AND tenant_id = ?", [Number(c.req.param("id")), tenant]);
  if (!cliente) return c.json({ error: "Cliente não encontrado." }, 404);
  const vendas = await query(
    "SELECT * FROM vendas WHERE tenant_id = ? AND cliente_id = ? ORDER BY created_at DESC LIMIT 50",
    [tenant, Number(c.req.param("id"))],
  );
  const pedidos = await query(
    "SELECT * FROM pedidos WHERE tenant_id = ? AND cliente_id = ? ORDER BY created_at DESC LIMIT 50",
    [tenant, Number(c.req.param("id"))],
  );
  return c.json({ ...cliente, vendas, pedidos });
});

ownerRoutes.post("/api/owner/clientes", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { name?: string; phone?: string } | null;
  const name = String(body?.name ?? "").trim();
  const phoneRaw = String(body?.phone ?? "").trim();
  if (name.length < 2) return c.json({ error: "Informe o nome." }, 400);
  if (!isValidPhoneBR(phoneRaw)) return c.json({ error: "Telefone precisa de DDD." }, 400);
  const phone = formatPhoneBR(phoneRaw);
  const dupe = await get("SELECT id FROM clientes WHERE tenant_id = ? AND phone = ?", [tenant, phone]);
  if (dupe) return c.json({ error: "Já existe cliente com este telefone." }, 409);
  const res = await run(
    "INSERT INTO clientes (tenant_id, name, phone) VALUES (?, ?, ?)",
    [tenant, name, phone],
  );
  const cliente = await get("SELECT * FROM clientes WHERE id = ? AND tenant_id = ?", [Number(res.lastInsertRowid), tenant]);
  return c.json({ ok: true, cliente }, 201);
});

ownerRoutes.patch("/api/owner/clientes/:id/opt-out", async (c) => {
  if (!(await guard(c))) return c.json({ error: "Login necessário." }, 401);
  const tenant = tenantId(c);
  const body = await c.req.json().catch(() => null) as { nao_receber_whatsapp?: boolean } | null;
  const flag = body?.nao_receber_whatsapp === false ? 0 : 1;
  const existing = await get("SELECT id FROM clientes WHERE id = ? AND tenant_id = ?", [Number(c.req.param("id")), tenant]);
  if (!existing) return c.json({ error: "Cliente não encontrado." }, 404);
  await run(
    "UPDATE clientes SET nao_receber_whatsapp = ?, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?",
    [flag, Number(c.req.param("id")), tenant],
  );
  return c.json({ ok: true, nao_receber_whatsapp: flag });
});
