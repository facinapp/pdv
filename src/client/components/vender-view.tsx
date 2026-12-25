import { useMemo, useState } from "preact/hooks";
import { api, mensagemErro, type Produto } from "../api";
import { formatBRL, formatPhoneBR } from "../../shared/format";
import { useAsync } from "./use-async";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";
import type { Go } from "../screens";

interface CartItem {
  produto: Produto;
  quantidade: number;
}

const PAGAMENTOS = [
  ["pix", "Pix"],
  ["dinheiro", "Dinheiro"],
  ["cartao", "Cartão"],
] as const;

export function VenderView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("vender-produtos", () =>
    api<{ produtos: Produto[] }>("GET", "/api/owner/produtos"),
  );
  const [busca, setBusca] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [desconto, setDesconto] = useState("");
  const [forma, setForma] = useState<(typeof PAGAMENTOS)[number][0]>("pix");
  const [clienteNome, setClienteNome] = useState("");
  const [clienteTel, setClienteTel] = useState("");
  const [erroVenda, setErroVenda] = useState("");
  const [fechando, setFechando] = useState(false);
  const [ok, setOk] = useState<{ id: string; pix: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  const ativos = (data?.produtos ?? []).filter((p) => p.ativo === 1);
  const filtrados = useMemo(() => {
    const q = busca.trim().toLowerCase();
    if (!q) return ativos;
    return ativos.filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q));
  }, [ativos, busca]);

  const subtotal = cart.reduce((s, i) => s + i.produto.price * i.quantidade, 0);
  const descontoNum = Math.max(0, Number(desconto.replace(",", ".")) || 0);
  const total = Math.max(0, Math.round((subtotal - descontoNum) * 100) / 100);

  function add(p: Produto) {
    setOk(null);
    setCart((prev) => {
      const found = prev.find((i) => i.produto.id === p.id);
      if (found) {
        if (found.quantidade >= p.stock) return prev;
        return prev.map((i) => i.produto.id === p.id ? { ...i, quantidade: i.quantidade + 1 } : i);
      }
      if (p.stock <= 0) return prev;
      return [...prev, { produto: p, quantidade: 1 }];
    });
  }

  function dec(id: number) {
    setCart((prev) => prev
      .map((i) => i.produto.id === id ? { ...i, quantidade: i.quantidade - 1 } : i)
      .filter((i) => i.quantidade > 0));
  }

  async function fechar() {
    setErroVenda("");
    setFechando(true);
    try {
      const res = await api<{ venda: { identifier: string }; pix_payload?: string }>("POST", "/api/owner/vendas", {
        itens: cart.map((i) => ({ produto_id: i.produto.id, quantidade: i.quantidade })),
        desconto: descontoNum,
        forma_pagamento: forma,
        cliente_nome: clienteNome || undefined,
        cliente_telefone: clienteTel || undefined,
      });
      setOk({ id: res.venda.identifier, pix: res.pix_payload ?? "" });
      setCart([]);
      setDesconto("");
      setClienteNome("");
      setClienteTel("");
      reload();
    } catch (e) {
      setErroVenda(mensagemErro(e, "Não foi possível fechar a venda."));
    } finally {
      setFechando(false);
    }
  }

  async function copiarPix() {
    if (!ok?.pix) return;
    try {
      await navigator.clipboard.writeText(ok.pix);
      setCopiado(true);
    } catch {
      setCopiado(false);
      setErroVenda("Não foi possível copiar. Segure o código e copie.");
    }
  }

  if (loading) return <Skeleton rows={5} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os produtos."} onRetry={reload} />;
  if (ativos.length === 0) {
    return (
      <section>
        <h1>Vender</h1>
        <EmptyState
          title="Nada no balcão"
          hint="Cadastre um produto para começar a vender."
          action="Cadastrar produto"
          onAction={() => go({ id: "produto-novo" })}
        />
      </section>
    );
  }

  return (
    <section>
      <h1>Vender</h1>
      <p class="meta" style={{ marginTop: -8 }}>Venda de balcão sem nota fiscal, para MEI. O facin PDV não emite nota fiscal.</p>
      {ok ? (
        <div class="card" style={{ marginBottom: 16 }}>
          <p class="kicker">Venda fechada</p>
          <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>{ok.id}</p>
          {ok.pix ? (
            <>
              <p class="meta">Código Pix para o cliente pagar.</p>
              <p class="font-mono" style={{ fontSize: 12, wordBreak: "break-all", marginTop: 8 }}>{ok.pix}</p>
              <button type="button" class="btn-secondary gap-top" onClick={copiarPix}>{copiado ? "Copiado" : "Copiar Pix"}</button>
            </>
          ) : null}
          <button type="button" class="btn-primary gap-top" onClick={() => { setOk(null); setCopiado(false); }}>Nova venda</button>
        </div>
      ) : null}

      <label class="label">Buscar produto</label>
      <input class="field" value={busca} placeholder="Nome ou categoria" onInput={(e) => setBusca((e.target as HTMLInputElement).value)} />

      <ul class="lista">
        {filtrados.map((p) => (
          <li key={p.id}>
            <button type="button" class="card card-btn" disabled={p.stock <= 0} onClick={() => add(p)}>
              <div class="entre">
                <span style={{ fontWeight: 650 }}>{p.name}</span>
                <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.price)}</span>
              </div>
              <p class="meta">{p.category} · {p.stock <= 0 ? "sem estoque" : `estoque ${p.stock}`}</p>
            </button>
          </li>
        ))}
      </ul>
      {filtrados.length === 0 ? <p class="meta gap-top">Nenhum produto com esse nome.</p> : null}

      {cart.length > 0 ? (
        <div class="dock">
          <h2 style={{ fontSize: "1.15rem", margin: "8px 0 12px" }}>Conta</h2>
          {cart.map((i) => (
            <div key={i.produto.id} class="entre" style={{ marginBottom: 8, alignItems: "center" }}>
              <span>{i.produto.name}</span>
              <span class="qty">
                <button type="button" class="choice" aria-label="Diminuir" onClick={() => dec(i.produto.id)}>−</button>
                <span class="font-mono" style={{ minWidth: 20, textAlign: "center", fontWeight: 700 }}>{i.quantidade}</span>
                <button type="button" class="choice" aria-label="Aumentar" onClick={() => add(i.produto)}>+</button>
              </span>
            </div>
          ))}
          <label class="label gap-top">Desconto em reais</label>
          <input class="field font-mono" inputMode="decimal" value={desconto} onInput={(e) => setDesconto((e.target as HTMLInputElement).value)} />
          <p class="label gap-top">Pagamento</p>
          <div class="pay">
            {PAGAMENTOS.map(([id, label]) => (
              <button key={id} type="button" class="choice" aria-pressed={forma === id} onClick={() => setForma(id)}>{label}</button>
            ))}
          </div>
          <label class="label gap-top">Cliente, se quiser</label>
          <input class="field" placeholder="Nome" value={clienteNome} onInput={(e) => setClienteNome((e.target as HTMLInputElement).value)} />
          <input class="field gap-top" placeholder="Telefone com DDD" inputMode="tel" value={clienteTel} onInput={(e) => setClienteTel(formatPhoneBR((e.target as HTMLInputElement).value))} />
          <p class="valor font-mono" style={{ fontSize: "1.5rem" }}>Total {formatBRL(total)}</p>
          {erroVenda ? <p class="banner banner-erro" role="alert">{erroVenda}</p> : null}
          <button type="button" class="btn-primary" disabled={fechando} onClick={fechar}>
            {fechando ? "Fechando…" : "Fechar venda"}
          </button>
        </div>
      ) : null}
    </section>
  );
}
