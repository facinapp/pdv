/** Painel do dono — hoje, PDV, pedidos e mais. */
import { useEffect, useMemo, useState } from "preact/hooks";
import { api, getToken, setToken, type Produto, type Pedido, type FilaItem } from "./api";
import { LoginView } from "./components/login-view";
import { formatBRL, formatPhoneBR } from "../shared/format";

type Tab = "hoje" | "pdv" | "pedidos" | "mais";

interface Resumo {
  shopName: string;
  vendas: number;
  receita_vendas: number;
  pedidos_abertos: number;
  pedidos_hoje: number;
  estoque_baixo: number;
  caixa_total: number;
  por_forma: Record<string, number>;
}

interface CartItem {
  produto: Produto;
  quantidade: number;
}

const STATUS_LABEL: Record<string, string> = {
  aberto: "Aberto",
  preparo: "Em preparo",
  pronto: "Pronto",
  entregue: "Entregue",
  cancelado: "Cancelado",
};

const STATUS_STYLE: Record<string, { color: string; bg: string; border?: string }> = {
  aberto: { color: "#78440A", bg: "#FBF0D9", border: "#D6A146" },
  preparo: { color: "#78440A", bg: "#FBF0D9", border: "#D6A146" },
  pronto: { color: "#0D4F2F", bg: "#E3F1EA" },
  entregue: { color: "#0D4F2F", bg: "#E3F1EA" },
  cancelado: { color: "#8B1D1D", bg: "#FBE6E4", border: "#C8524B" },
};

export function App() {
  const [ready, setReady] = useState(false);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [tab, setTab] = useState<Tab>("hoje");
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [pedidos, setPedidos] = useState<Pedido[]>([]);
  const [fila, setFila] = useState<FilaItem[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [busca, setBusca] = useState("");
  const [desconto, setDesconto] = useState("0");
  const [forma, setForma] = useState("pix");
  const [clienteTel, setClienteTel] = useState("");
  const [clienteNome, setClienteNome] = useState("");
  const [erro, setErro] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [maisView, setMaisView] = useState<"menu" | "caixa" | "produtos" | "clientes" | "config" | "mensagens" | "retorno">("menu");
  const [caixa, setCaixa] = useState<{ total: number; por_forma: Record<string, number>; movimentos: unknown[] } | null>(null);
  const [settings, setSettings] = useState<{ nome: string; whatsapp: string; endereco: string; retorno_dias: number } | null>(null);
  const [retorno, setRetorno] = useState<unknown[]>([]);

  async function boot() {
    setErro("");
    try {
      const status = await api<{ hasPin: boolean; accessConfigured: boolean }>("GET", "/api/owner/status");
      setHasPin(status.hasPin);
      if (status.hasPin && !getToken()) {
        setNeedsLogin(true);
        setReady(true);
        return;
      }
      await loadHoje();
      setNeedsLogin(false);
      setReady(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao abrir o painel.");
      setReady(true);
    }
  }

  async function loadHoje() {
    const [r, f] = await Promise.all([
      api<Resumo>("GET", "/api/owner/resumo"),
      api<{ fila: FilaItem[] }>("GET", "/api/lembretes"),
    ]);
    setResumo(r);
    setFila(f.fila.filter((i) => i.status === "pendente"));
  }

  useEffect(() => {
    boot();
  }, []);

  useEffect(() => {
    if (!ready || needsLogin) return;
    if (tab === "pdv") {
      api<{ produtos: Produto[] }>("GET", "/api/owner/produtos").then((d) => setProdutos(d.produtos.filter((p) => p.ativo === 1)));
    }
    if (tab === "pedidos") {
      api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos").then((d) => setPedidos(d.pedidos));
    }
    if (tab === "hoje") loadHoje().catch(() => {});
  }, [tab, ready, needsLogin]);

  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (!q) return produtos;
    return produtos.filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q));
  }, [produtos, busca]);

  const subtotal = cart.reduce((s, i) => s + i.produto.price * i.quantidade, 0);
  const descontoNum = Math.max(0, Number(desconto) || 0);
  const total = Math.max(0, Math.round((subtotal - descontoNum) * 100) / 100);

  function addCart(p: Produto) {
    setCart((prev) => {
      const found = prev.find((i) => i.produto.id === p.id);
      if (found) {
        if (found.quantidade >= p.stock) return prev;
        return prev.map((i) => i.produto.id === p.id ? { ...i, quantidade: i.quantidade + 1 } : i);
      }
      return [...prev, { produto: p, quantidade: 1 }];
    });
  }

  async function fecharVenda() {
    setErro("");
    setOkMsg("");
    try {
      const res = await api<{ venda: { identifier: string } }>("POST", "/api/owner/vendas", {
        itens: cart.map((i) => ({ produto_id: i.produto.id, quantidade: i.quantidade })),
        desconto: descontoNum,
        forma_pagamento: forma,
        cliente_nome: clienteNome || undefined,
        cliente_telefone: clienteTel || undefined,
      });
      setOkMsg(`Venda ${res.venda.identifier} fechada.`);
      setCart([]);
      setDesconto("0");
      setClienteTel("");
      setClienteNome("");
      const prods = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
      setProdutos(prods.produtos.filter((p) => p.ativo === 1));
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível fechar a venda.");
    }
  }

  async function mudarStatus(pedido: Pedido, status: string) {
    setErro("");
    try {
      const body: Record<string, string> = { status };
      if (status === "entregue") body.forma_pagamento = pedido.forma_pagamento || "pix";
      await api("PATCH", `/api/owner/pedidos/${pedido.id}/status`, body);
      const d = await api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos");
      setPedidos(d.pedidos);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível atualizar o pedido.");
    }
  }

  async function openMais(view: typeof maisView) {
    setMaisView(view);
    setErro("");
    try {
      if (view === "caixa") {
        setCaixa(await api("GET", "/api/owner/caixa"));
      } else if (view === "produtos") {
        const d = await api<{ produtos: Produto[] }>("GET", "/api/owner/produtos");
        setProdutos(d.produtos);
      } else if (view === "config") {
        setSettings(await api("GET", "/api/settings"));
      } else if (view === "retorno") {
        const d = await api<{ lista: unknown[] }>("GET", "/api/retencao/retorno");
        setRetorno(d.lista);
      } else if (view === "clientes") {
        /* list rendered on demand */
        await api("GET", "/api/owner/clientes");
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar.");
    }
  }

  if (!ready) {
    return <div style={{ padding: 20, maxWidth: 480, margin: "0 auto" }}>Abrindo o painel…</div>;
  }

  if (needsLogin) {
    return <LoginView hasPin={hasPin} onDone={() => { setNeedsLogin(false); boot(); }} />;
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", minHeight: "100dvh", paddingBottom: 80 }}>
      <header style={{ padding: "16px 20px 8px", borderBottom: "1px solid #D4CEC2" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 20, color: "#12663D" }}>facin.app</p>
        <p style={{ margin: "4px 0 0", color: "#4A4640", fontSize: 14 }}>{resumo?.shopName || "PDV Piloto"}</p>
      </header>

      <main style={{ padding: "16px 20px" }}>
        {erro && <p style={{ color: "#8B1D1D", marginBottom: 12 }}>{erro}</p>}
        {okMsg && <p style={{ color: "#0D4F2F", marginBottom: 12 }}>{okMsg}</p>}

        {tab === "hoje" && resumo && (
          <section>
            <h1 style={{ fontSize: 24, margin: "0 0 16px" }}>Hoje</h1>
            <div class="card" style={{ marginBottom: 12 }}>
              <p style={{ margin: 0, color: "#57534C", fontSize: 14 }}>Caixa do dia</p>
              <p class="font-mono" style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 700 }}>{formatBRL(resumo.caixa_total)}</p>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <div class="card">
                <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>Vendas</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontWeight: 700, fontSize: 19 }}>{resumo.vendas}</p>
              </div>
              <div class="card">
                <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>Pedidos abertos</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontWeight: 700, fontSize: 19 }}>{resumo.pedidos_abertos}</p>
              </div>
              <div class="card">
                <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>Receita balcão</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontWeight: 700, fontSize: 16 }}>{formatBRL(resumo.receita_vendas)}</p>
              </div>
              <div class="card">
                <p style={{ margin: 0, color: "#57534C", fontSize: 13 }}>Estoque baixo</p>
                <p class="font-mono" style={{ margin: "4px 0 0", fontWeight: 700, fontSize: 19 }}>{resumo.estoque_baixo}</p>
              </div>
            </div>

            {fila.length > 0 && (
              <>
                <h2 style={{ fontSize: 19, margin: "24px 0 12px" }}>Confirmar no WhatsApp</h2>
                {fila.map((item) => (
                  <div key={item.id} class="card" style={{ marginBottom: 10 }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{item.cliente_name} · {item.identifier}</p>
                    <p style={{ margin: "6px 0 12px", color: "#57534C", fontSize: 13 }}>{item.mensagem}</p>
                    {item.whatsapp_link && (
                      <a
                        href={item.whatsapp_link}
                        target="_blank"
                        rel="noopener noreferrer"
                        class="btn-primary"
                        style={{ textDecoration: "none", marginBottom: 8 }}
                        onClick={() => api("POST", `/api/lembretes/${item.id}/enviado`).then(() => loadHoje())}
                      >
                        Enviar no WhatsApp
                      </a>
                    )}
                  </div>
                ))}
              </>
            )}
          </section>
        )}

        {tab === "pdv" && (
          <section>
            <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Venda no balcão</h1>
            <label class="label">Buscar produto</label>
            <input class="field" value={busca} onInput={(e) => setBusca((e.target as HTMLInputElement).value)} placeholder="Nome ou categoria" />

            <div style={{ marginTop: 16, maxHeight: 280, overflowY: "auto" }}>
              {filtrados.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  class="card"
                  style={{ width: "100%", textAlign: "left", marginBottom: 8, cursor: "pointer", minHeight: 48 }}
                  onClick={() => addCart(p)}
                  disabled={p.stock <= 0}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontWeight: 600 }}>{p.name}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.price)}</span>
                  </div>
                  <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>
                    {p.category} · estoque {p.stock}
                  </p>
                </button>
              ))}
            </div>

            {cart.length > 0 && (
              <div style={{ marginTop: 20, borderTop: "1px solid #D4CEC2", paddingTop: 16 }}>
                <h2 style={{ fontSize: 19, margin: "0 0 12px" }}>Carrinho</h2>
                {cart.map((i) => (
                  <div key={i.produto.id} style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                    <span>{i.quantidade}× {i.produto.name}</span>
                    <span class="font-mono">{formatBRL(i.produto.price * i.quantidade)}</span>
                  </div>
                ))}
                <label class="label" style={{ marginTop: 12 }}>Desconto (R$)</label>
                <input class="field font-mono" value={desconto} onInput={(e) => setDesconto((e.target as HTMLInputElement).value)} inputMode="decimal" />
                <label class="label" style={{ marginTop: 12 }}>Pagamento</label>
                <select class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
                  <option value="pix">Pix</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                </select>
                <label class="label" style={{ marginTop: 12 }}>Cliente (opcional)</label>
                <input class="field" placeholder="Nome" value={clienteNome} onInput={(e) => setClienteNome((e.target as HTMLInputElement).value)} style={{ marginBottom: 8 }} />
                <input class="field" placeholder="Telefone com DDD" value={clienteTel} onInput={(e) => setClienteTel(formatPhoneBR((e.target as HTMLInputElement).value))} inputMode="tel" />
                <p class="font-mono" style={{ margin: "16px 0", fontWeight: 700, fontSize: 24 }}>Total {formatBRL(total)}</p>
                <button class="btn-primary" onClick={fecharVenda}>Fechar venda</button>
              </div>
            )}
          </section>
        )}

        {tab === "pedidos" && (
          <section>
            <h1 style={{ fontSize: 24, margin: "0 0 16px" }}>Pedidos</h1>
            {pedidos.length === 0 && <p style={{ color: "#57534C" }}>Nenhum pedido ainda.</p>}
            {pedidos.map((p) => {
              const st = STATUS_STYLE[p.status] ?? STATUS_STYLE.aberto;
              return (
                <div key={p.id} class="card" style={{ marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
                    <div>
                      <p style={{ margin: 0, fontWeight: 600 }}>{p.identifier} · {p.cliente_nome}</p>
                      <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>
                        {p.tipo} · {p.cliente_telefone}
                      </p>
                    </div>
                    <span class="pill" style={{ color: st.color, background: st.bg, border: st.border ? `1px solid ${st.border}` : undefined }}>
                      {STATUS_LABEL[p.status] ?? p.status}
                    </span>
                  </div>
                  <p class="font-mono" style={{ margin: "10px 0", fontWeight: 700 }}>{formatBRL(p.total)}</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {p.status === "aberto" && <button type="button" class="btn-secondary" style={{ width: "auto", padding: "0 16px", height: 48 }} onClick={() => mudarStatus(p, "preparo")}>Preparar</button>}
                    {p.status === "preparo" && <button type="button" class="btn-secondary" style={{ width: "auto", padding: "0 16px", height: 48 }} onClick={() => mudarStatus(p, "pronto")}>Pronto</button>}
                    {p.status === "pronto" && <button type="button" class="btn-secondary" style={{ width: "auto", padding: "0 16px", height: 48 }} onClick={() => mudarStatus(p, "entregue")}>Entregar</button>}
                    {["aberto", "preparo", "pronto"].includes(p.status) && (
                      <button type="button" class="btn-secondary" style={{ width: "auto", padding: "0 16px", height: 48 }} onClick={() => mudarStatus(p, "cancelado")}>Cancelar</button>
                    )}
                  </div>
                </div>
              );
            })}
          </section>
        )}

        {tab === "mais" && (
          <section>
            {maisView === "menu" && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 16px" }}>Mais</h1>
                {[
                  ["caixa", "Caixa do dia"],
                  ["produtos", "Produtos"],
                  ["clientes", "Clientes"],
                  ["retorno", "Hora de voltar"],
                  ["mensagens", "Mensagens"],
                  ["config", "Configurações"],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    class="btn-secondary"
                    style={{ marginBottom: 10, justifyContent: "flex-start", paddingLeft: 16 }}
                    onClick={() => openMais(id as typeof maisView)}
                  >
                    {label}
                  </button>
                ))}
                <button
                  type="button"
                  class="btn-secondary"
                  style={{ marginTop: 16 }}
                  onClick={() => { setToken(null); setNeedsLogin(true); setHasPin(true); }}
                >
                  Sair
                </button>
              </>
            )}

            {maisView !== "menu" && (
              <button type="button" onClick={() => setMaisView("menu")} style={{ background: "none", border: "none", color: "#12663D", fontWeight: 600, marginBottom: 12, padding: 0, cursor: "pointer", minHeight: 48 }}>
                Voltar
              </button>
            )}

            {maisView === "caixa" && caixa && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Caixa do dia</h1>
                <p class="font-mono" style={{ fontSize: 28, fontWeight: 700, margin: "0 0 16px" }}>{formatBRL(caixa.total)}</p>
                {Object.entries(caixa.por_forma).map(([k, v]) => (
                  <div key={k} style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
                    <span style={{ textTransform: "capitalize" }}>{k}</span>
                    <span class="font-mono" style={{ fontWeight: 600 }}>{formatBRL(Number(v))}</span>
                  </div>
                ))}
              </>
            )}

            {maisView === "produtos" && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Produtos</h1>
                {produtos.map((p) => (
                  <div key={p.id} class="card" style={{ marginBottom: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between" }}>
                      <span style={{ fontWeight: 600 }}>{p.name}</span>
                      <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.price)}</span>
                    </div>
                    <p style={{ margin: "4px 0 0", color: p.stock <= p.estoque_minimo ? "#78440A" : "#57534C", fontSize: 13 }}>
                      {p.category} · estoque {p.stock}
                      {p.stock <= p.estoque_minimo ? " · baixo" : ""}
                    </p>
                  </div>
                ))}
              </>
            )}

            {maisView === "config" && settings && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Configurações</h1>
                <label class="label">Nome da loja</label>
                <input class="field" value={settings.nome} onInput={(e) => setSettings({ ...settings, nome: (e.target as HTMLInputElement).value })} />
                <label class="label" style={{ marginTop: 12 }}>WhatsApp</label>
                <input class="field" value={settings.whatsapp} onInput={(e) => setSettings({ ...settings, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })} />
                <label class="label" style={{ marginTop: 12 }}>Endereço</label>
                <input class="field" value={settings.endereco} onInput={(e) => setSettings({ ...settings, endereco: (e.target as HTMLInputElement).value })} />
                <label class="label" style={{ marginTop: 12 }}>Dias para "Hora de voltar"</label>
                <input class="field font-mono" type="number" value={settings.retorno_dias} onInput={(e) => setSettings({ ...settings, retorno_dias: Number((e.target as HTMLInputElement).value) })} />
                <button
                  class="btn-primary"
                  style={{ marginTop: 20 }}
                  onClick={async () => {
                    try {
                      const res = await api<{ settings: typeof settings }>("PUT", "/api/settings", settings);
                      setSettings(res.settings);
                      setOkMsg("Configurações salvas.");
                    } catch (e) {
                      setErro(e instanceof Error ? e.message : "Falha ao salvar.");
                    }
                  }}
                >
                  Salvar
                </button>
              </>
            )}

            {maisView === "retorno" && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Hora de voltar</h1>
                {retorno.length === 0 && <p style={{ color: "#57534C" }}>Ninguém na lista agora.</p>}
                {(retorno as { cliente_name: string; dias_sem_visita: number; mensagem: string; whatsapp_link: string }[]).map((r, i) => (
                  <div key={i} class="card" style={{ marginBottom: 10 }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{r.cliente_name}</p>
                    <p style={{ margin: "4px 0 10px", color: "#57534C", fontSize: 13 }}>{r.dias_sem_visita} dias sem compra</p>
                    {r.whatsapp_link && (
                      <a href={r.whatsapp_link} target="_blank" rel="noopener noreferrer" class="btn-secondary" style={{ textDecoration: "none" }}>
                        Enviar no WhatsApp
                      </a>
                    )}
                  </div>
                ))}
              </>
            )}

            {maisView === "mensagens" && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Mensagens</h1>
                <p style={{ color: "#4A4640", fontSize: 15 }}>
                  Escreva com {"{nome}"} e envie pelo WhatsApp do celular. Sem disparo automático.
                </p>
              </>
            )}

            {maisView === "clientes" && (
              <>
                <h1 style={{ fontSize: 24, margin: "0 0 12px" }}>Clientes</h1>
                <ClientesList />
              </>
            )}
          </section>
        )}
      </main>

      <nav style={{
        position: "fixed", bottom: 0, left: 0, right: 0, height: 64,
        background: "#FAF8F4", borderTop: "1px solid #B5AEA0",
        display: "flex", maxWidth: 480, margin: "0 auto",
      }}>
        {([
          ["hoje", "Hoje"],
          ["pdv", "PDV"],
          ["pedidos", "Pedidos"],
          ["mais", "Mais"],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => { setTab(id); setMaisView("menu"); setOkMsg(""); setErro(""); }}
            style={{
              flex: 1, border: "none", background: "none", cursor: "pointer",
              fontWeight: 600, fontSize: 14, minHeight: 48,
              color: tab === id ? "#12663D" : "#57534C",
            }}
          >
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function ClientesList() {
  const [clientes, setClientes] = useState<{ id: number; name: string; phone: string }[]>([]);
  useEffect(() => {
    api<{ clientes: { id: number; name: string; phone: string }[] }>("GET", "/api/owner/clientes")
      .then((d) => setClientes(d.clientes))
      .catch(() => {});
  }, []);
  if (clientes.length === 0) return <p style={{ color: "#57534C" }}>Nenhum cliente ainda.</p>;
  return (
    <>
      {clientes.map((c) => (
        <div key={c.id} class="card" style={{ marginBottom: 10 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>{c.name}</p>
          <p class="font-mono" style={{ margin: "4px 0 0", color: "#57534C", fontSize: 14 }}>{c.phone}</p>
        </div>
      ))}
    </>
  );
}
