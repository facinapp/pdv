/** Cardápio público em /p/<slug> — pedido do cliente. */
import { useEffect, useMemo, useState } from "preact/hooks";
import { formatBRL, formatPhoneBR, isValidPhoneBR } from "../../shared/format";

interface Produto {
  id: number;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
}

interface CartItem {
  produto: Produto;
  quantidade: number;
}

function slugFromPath(): string {
  const m = /^\/p\/([a-z0-9][a-z0-9_-]{0,63})\/?$/.exec(window.location.pathname);
  return m?.[1] ?? "default";
}

export function Vitrine() {
  const slug = slugFromPath();
  const [nome, setNome] = useState("");
  const [produtos, setProdutos] = useState<Produto[]>([]);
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
    const q = `?tenant=${encodeURIComponent(slug)}`;
    fetch(`/api/public/loja${q}`)
      .then((r) => r.json())
      .then((d) => setNome(d.nome || slug))
      .catch(() => setNome(slug));
    fetch(`/api/public/produtos${q}`)
      .then((r) => r.json())
      .then((d) => setProdutos(d.produtos ?? []))
      .catch((e) => setErro(e.message));
  }, [slug]);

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
        if (found.quantidade >= produto.stock) return prev;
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
      if (!res.ok) throw new Error(data.error || `Erro ${res.status}`);
      setPedidoId(data.identifier);
      setPasso("ok");
      setCart([]);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível enviar o pedido.");
    } finally {
      setEnviando(false);
    }
  }

  if (passo === "ok") {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D" }}>facin.app</p>
        <h1 style={{ fontSize: 24, margin: "16px 0 8px" }}>Pedido enviado</h1>
        <p style={{ color: "#4A4640" }}>
          Seu pedido <span class="font-mono" style={{ fontWeight: 700 }}>{pedidoId}</span> chegou na {nome}.
          Acompanhe pelo telefone cadastrado.
        </p>
        <button class="btn-primary" style={{ marginTop: 24 }} onClick={() => setPasso("cardapio")}>
          Fazer outro pedido
        </button>
      </div>
    );
  }

  if (passo === "dados") {
    return (
      <div style={{ maxWidth: 480, margin: "0 auto", padding: 20, minHeight: "100dvh" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D" }}>facin.app</p>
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
      <header style={{ padding: "16px 0" }}>
        <p style={{ margin: 0, fontWeight: 700, fontSize: 28, color: "#12663D" }}>facin.app</p>
        <h1 style={{ fontSize: 24, margin: "12px 0 4px", fontWeight: 600 }}>{nome || "Cardápio"}</h1>
        <p style={{ margin: 0, color: "#4A4640", fontSize: 16 }}>Escolha os itens e envie o pedido.</p>
      </header>

      {erro && <p style={{ color: "#8B1D1D" }}>{erro}</p>}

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
                    <button type="button" class="btn-secondary" style={{ width: 48, height: 48, padding: 0, flexShrink: 0 }} onClick={() => add(p)} disabled={p.stock <= 0}>
                      +
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      ))}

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
