/** Cardápio público em /p/<slug>. Pedido do cliente, com os dados reais da loja. */
import { useEffect, useMemo, useState } from "preact/hooks";
import { mensagemErro } from "../api";
import { formatBRL, formatPhoneBR, isValidPhoneBR } from "../../shared/format";
import { FichaLoja } from "./ficha-loja";
import { MarcaFacin } from "../components/marca-facin";
import { ErrorState } from "../components/ui/error-state";
import { Skeleton } from "../components/ui/skeleton";

interface Produto {
  id: number;
  name: string;
  description: string;
  category: string;
  price: number;
  /** A vitrine só diz se tem; o estoque exato fica no painel do dono. */
  disponivel: boolean;
}

interface CartItem {
  produto: Produto;
  quantidade: number;
}

function slugFromPath(): string {
  const m = /^\/p\/([a-z0-9][a-z0-9_-]{0,63})\/?$/.exec(window.location.pathname);
  return m?.[1] ?? "default";
}

/** Teto por produto no pedido público (igual a MAX_QTD_POR_PRODUTO do servidor). */
const MAX_QTD_POR_PRODUTO = 20;

export function Vitrine() {
  const slug = slugFromPath();
  const [nome, setNome] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [enderecoLoja, setEnderecoLoja] = useState("");
  const [horario, setHorario] = useState("");
  const [mostrarMarca, setMostrarMarca] = useState(true);
  const [marca, setMarca] = useState("Pedido feito com o facin");
  const [fiscal, setFiscal] = useState("");
  const [produtos, setProdutos] = useState<Produto[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [tentativa, setTentativa] = useState(0);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [passo, setPasso] = useState<"cardapio" | "dados" | "ok">("cardapio");
  const [clienteNome, setClienteNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [tipo, setTipo] = useState<"retirada" | "entrega">("retirada");
  const [endereco, setEndereco] = useState("");
  const [observacoes, setObservacoes] = useState("");
  const [forma, setForma] = useState("pix");
  const [termo, setTermo] = useState(false);
  const [erro, setErro] = useState("");
  const [pedidoId, setPedidoId] = useState("");
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    let live = true;
    const q = `?tenant=${encodeURIComponent(slug)}`;
    setCarregando(true);
    setErro("");
    Promise.all([
      fetch(`/api/public/loja${q}`).then((r) => r.json()),
      fetch(`/api/public/produtos${q}`).then((r) => r.json()),
    ])
      .then(([loja, cardapio]) => {
        if (!live) return;
        setNome(typeof loja.nome === "string" ? loja.nome : "");
        setWhatsapp(typeof loja.whatsapp === "string" ? loja.whatsapp : "");
        setEnderecoLoja(typeof loja.endereco === "string" ? loja.endereco : "");
        setHorario(typeof loja.horario === "string" ? loja.horario : "");
        setMostrarMarca(loja.mostrarMarca !== false);
        setMarca(typeof loja.marca === "string" && loja.marca ? loja.marca : "Pedido feito com o facin");
        setFiscal(typeof loja.fiscal === "string" ? loja.fiscal : "");
        setProdutos(cardapio.produtos ?? []);
      })
      .catch((e) => {
        if (live) setErro(mensagemErro(e, "Não foi possível abrir o cardápio."));
      })
      .finally(() => {
        if (live) setCarregando(false);
      });
    return () => {
      live = false;
    };
  }, [slug, tentativa]);

  const total = useMemo(
    () => cart.reduce((s, i) => s + i.produto.price * i.quantidade, 0),
    [cart],
  );

  const categorias = useMemo(() => {
    const map = new Map<string, Produto[]>();
    for (const p of produtos) {
      const list = map.get(p.category) ?? [];
      list.push(p);
      map.set(p.category, list);
    }
    return [...map.entries()];
  }, [produtos]);

  function add(produto: Produto) {
    setCart((prev) => {
      const found = prev.find((i) => i.produto.id === produto.id);
      if (found) {
        // Teto do pedido público (o servidor confere de novo: lib/pedidos.ts).
        if (found.quantidade >= MAX_QTD_POR_PRODUTO) return prev;
        return prev.map((i) => i.produto.id === produto.id ? { ...i, quantidade: i.quantidade + 1 } : i);
      }
      return [...prev, { produto, quantidade: 1 }];
    });
  }

  function dec(produtoId: number) {
    setCart((prev) =>
      prev
        .map((i) => i.produto.id === produtoId ? { ...i, quantidade: i.quantidade - 1 } : i)
        .filter((i) => i.quantidade > 0),
    );
  }

  async function enviar() {
    setErro("");
    if (!isValidPhoneBR(telefone)) {
      setErro("Telefone precisa de DDD.");
      return;
    }
    if (!termo) {
      setErro("Aceite o termo de uso dos dados.");
      return;
    }
    setEnviando(true);
    try {
      const res = await fetch(`/api/public/pedidos?tenant=${encodeURIComponent(slug)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          nome: clienteNome,
          telefone,
          tipo,
          endereco,
          observacoes,
          forma_pagamento: forma,
          termo_aceito: termo,
          itens: cart.map((i) => ({ produto_id: i.produto.id, quantidade: i.quantidade })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : "Não foi possível enviar o pedido.");
      setPedidoId(data.identifier);
      setPasso("ok");
      setCart([]);
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível enviar o pedido."));
    } finally {
      setEnviando(false);
    }
  }

  if (passo === "ok") {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
        <p class="marca">facin</p>
        <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>Pedido enviado</h1>
        <p style={{ color: "#4A4640" }}>
          Seu pedido <span class="font-mono" style={{ fontWeight: 700 }}>{pedidoId}</span> chegou na {nome}.
          A loja confirma o pedido e separa os produtos. Acompanhe com este código e o seu telefone.
        </p>
        <button class="btn-primary" style={{ marginTop: 24 }} onClick={() => setPasso("cardapio")}>
          Fazer outro pedido
        </button>
        <MarcaFacin mostrar={mostrarMarca} texto={marca} />
      </div>
    );
  }

  if (passo === "dados") {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
        <p class="marca">facin</p>
        <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>Seus dados</h1>
        <p style={{ color: "#4A4640", marginBottom: 20 }}>Total {formatBRL(total)}</p>

        <label class="label">Nome</label>
        <input class="field" value={clienteNome} onInput={(e) => setClienteNome((e.target as HTMLInputElement).value)} />

        <label class="label" style={{ marginTop: 14 }}>Telefone com DDD</label>
        <input
          class="field"
          value={telefone}
          onInput={(e) => setTelefone(formatPhoneBR((e.target as HTMLInputElement).value))}
          inputMode="tel"
        />

        <label class="label" style={{ marginTop: 14 }}>Como prefere</label>
        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          <button type="button" class={tipo === "retirada" ? "btn-primary" : "btn-secondary"} style={{ flex: 1 }} onClick={() => setTipo("retirada")}>Retirada</button>
          <button type="button" class={tipo === "entrega" ? "btn-primary" : "btn-secondary"} style={{ flex: 1 }} onClick={() => setTipo("entrega")}>Entrega</button>
        </div>

        {tipo === "entrega" && (
          <>
            <label class="label">Endereço</label>
            <input class="field" value={endereco} onInput={(e) => setEndereco((e.target as HTMLInputElement).value)} />
          </>
        )}

        <label class="label" style={{ marginTop: 14 }}>Forma de pagamento</label>
        <select class="field" value={forma} onChange={(e) => setForma((e.target as HTMLSelectElement).value)}>
          <option value="pix">Pix</option>
          <option value="dinheiro">Dinheiro</option>
          <option value="cartao">Cartão</option>
        </select>

        <label class="label" style={{ marginTop: 14 }}>Observações</label>
        <input class="field" value={observacoes} onInput={(e) => setObservacoes((e.target as HTMLInputElement).value)} />

        <label style={{ display: "flex", gap: 10, alignItems: "flex-start", marginTop: 16, fontSize: 14, color: "#4A4640" }}>
          <input type="checkbox" checked={termo} onChange={(e) => setTermo((e.target as HTMLInputElement).checked)} style={{ marginTop: 4 }} />
          Autorizo o uso do nome e telefone para este pedido e avisos da loja.
        </label>

        {erro && <p style={{ color: "#8B1D1D", marginTop: 12 }}>{erro}</p>}

        <button class="btn-primary" style={{ marginTop: 20 }} disabled={enviando} onClick={enviar}>
          {enviando ? "Enviando…" : "Enviar pedido"}
        </button>
        <button class="btn-secondary" style={{ marginTop: 10 }} onClick={() => setPasso("cardapio")}>
          Voltar ao cardápio
        </button>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 480, margin: "0 auto", padding: "20px 20px 100px", minHeight: "100dvh" }}>
      {carregando ? <Skeleton rows={4} /> : erro ? (
        <ErrorState message={erro} onRetry={() => setTentativa((n) => n + 1)} />
      ) : (
        <FichaLoja nome={nome} whatsapp={whatsapp} endereco={enderecoLoja} horario={horario} />
      )}

      {!carregando && !erro && fiscal ? <p class="meta" style={{ marginTop: 12 }}>{fiscal}</p> : null}
      {!carregando && !erro && produtos.length > 0 ? (
        <p class="meta" style={{ marginTop: 16 }}>Escolha os itens e envie o pedido.</p>
      ) : null}

      {categorias.map(([cat, items]) => (
        <section key={cat} style={{ marginBottom: 24 }}>
          <h2 style={{ fontSize: 19, textTransform: "capitalize", margin: "0 0 12px" }}>{cat}</h2>
          {items.map((p) => {
            const inCart = cart.find((i) => i.produto.id === p.id);
            return (
              <div key={p.id} class="card" style={{ marginBottom: 10 }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                  <div style={{ flex: 1 }}>
                    <p style={{ margin: 0, fontWeight: 600 }}>{p.name}</p>
                    {p.description && <p style={{ margin: "4px 0 0", color: "#57534C", fontSize: 13 }}>{p.description}</p>}
                    <p class="font-mono" style={{ margin: "8px 0 0", fontWeight: 700 }}>{formatBRL(p.price)}</p>
                  </div>
                  {inCart ? (
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <button type="button" class="btn-secondary" style={{ width: 48, height: 48, padding: 0 }} onClick={() => dec(p.id)}>−</button>
                      <span class="font-mono" style={{ fontWeight: 700, minWidth: 20, textAlign: "center" }}>{inCart.quantidade}</span>
                      <button type="button" class="btn-secondary" style={{ width: 48, height: 48, padding: 0 }} onClick={() => add(p)}>+</button>
                    </div>
                  ) : (
                    <button type="button" class="btn-secondary" style={{ width: 48, height: 48, padding: 0, flexShrink: 0 }} onClick={() => add(p)} disabled={!p.disponivel}>
                      +
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ))}

      {!carregando && !erro ? <MarcaFacin mostrar={mostrarMarca} texto={marca} /> : null}

      {cart.length > 0 && (
        <div style={{
          position: "fixed", bottom: 0, left: 0, right: 0,
          background: "#FAF8F4", borderTop: "1px solid #B5AEA0",
          padding: "12px 20px calc(12px + env(safe-area-inset-bottom))",
        }}>
          <div style={{ maxWidth: 480, margin: "0 auto" }}>
            <button class="btn-primary" onClick={() => setPasso("dados")}>
              Continuar · {formatBRL(total)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
