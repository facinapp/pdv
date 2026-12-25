import { useState } from "preact/hooks";
import { api, getTenant, mensagemErro, type Pedido } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { pillPedido, quando, statusPedido } from "../labels";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

type Filtro = "aberto" | "todos";

export function PedidosView({ go }: { go: Go }) {
  // Começa pelos que esperam a confirmação da loja: é ali que o estoque
  // baixa. Em páginas ("Ver mais"), para nenhum pedido ficar escondido.
  const [filtro, setFiltro] = useState<Filtro>("aberto");
  const [extra, setExtra] = useState<Pedido[]>([]);
  const [mais, setMais] = useState<boolean | null>(null);
  const [erroMais, setErroMais] = useState("");
  const base = filtro === "aberto" ? "/api/owner/pedidos?status=aberto" : "/api/owner/pedidos";
  const { data, erro, loading, reload } = useAsync(`pedidos-${filtro}`, () =>
    api<{ pedidos: Pedido[]; mais?: boolean }>("GET", base),
  );

  function trocar(f: Filtro) {
    setFiltro(f);
    setExtra([]);
    setMais(null);
    setErroMais("");
  }

  async function verMais(ultimo: number) {
    setErroMais("");
    try {
      const sep = base.includes("?") ? "&" : "?";
      const res = await api<{ pedidos: Pedido[]; mais?: boolean }>("GET", `${base}${sep}antes=${ultimo}`);
      setExtra((e) => [...e, ...res.pedidos]);
      setMais(Boolean(res.mais));
    } catch (e) {
      setErroMais(mensagemErro(e, "Não foi possível carregar mais pedidos."));
    }
  }

  const abas = (
    <div class="seg" role="tablist" aria-label="Quais pedidos">
      <button type="button" class="choice" role="tab" aria-selected={filtro === "aberto"} aria-pressed={filtro === "aberto"} onClick={() => trocar("aberto")}>
        Aguardando confirmação
      </button>
      <button type="button" class="choice" role="tab" aria-selected={filtro === "todos"} aria-pressed={filtro === "todos"} onClick={() => trocar("todos")}>
        Todos
      </button>
    </div>
  );

  if (loading) return <section><h1>Pedidos</h1>{abas}<Skeleton rows={4} /></section>;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os pedidos."} onRetry={reload} />;
  const lista = [...data.pedidos, ...extra];
  const temMais = mais ?? Boolean(data.mais);
  return (
    <section>
      <h1>Pedidos</h1>
      {abas}
      {filtro === "aberto" ? (
        <p class="meta">O estoque só baixa quando você confirma o pedido. Pedido que você não reconhece, cancele.</p>
      ) : null}
      {lista.length === 0 ? (
        <EmptyState
          title={filtro === "aberto" ? "Nenhum pedido esperando" : "Nenhum pedido ainda"}
          hint="Os pedidos feitos no cardápio da loja aparecem aqui, do aberto até a entrega."
          action="Ver o cardápio"
          onAction={() => { window.location.href = `/p/${getTenant() || "default"}`; }}
        />
      ) : (
        <ul class="lista" style={{ marginTop: 0 }}>
          {lista.map((p) => (
            <li key={p.id}>
              <CardButton onClick={() => go({ id: "pedido", pedidoId: p.id })}>
                <div class="entre">
                  <span style={{ fontWeight: 650 }}>{p.identifier}</span>
                  <span class={pillPedido(p.status)}>{statusPedido(p.status)}</span>
                </div>
                <p class="meta">{p.cliente_nome} · {formatBRL(p.total)}</p>
                <p class="meta">{quando(p.created_at)}</p>
              </CardButton>
            </li>
          ))}
        </ul>
      )}
      {erroMais ? <p class="banner banner-erro" role="alert">{erroMais}</p> : null}
      {temMais && lista.length > 0 ? (
        <button type="button" class="btn-secondary" onClick={() => verMais(lista[lista.length - 1].id)}>Ver mais</button>
      ) : null}
    </section>
  );
}
