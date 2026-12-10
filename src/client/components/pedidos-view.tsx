import { api, getTenant, type Pedido } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { pillPedido, quando, statusPedido } from "../labels";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function PedidosView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("pedidos", () =>
    api<{ pedidos: Pedido[] }>("GET", "/api/owner/pedidos"),
  );
  if (loading) return <Skeleton rows={4} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os pedidos."} onRetry={reload} />;
  const lista = data.pedidos;
  return (
    <section>
      <h1>Pedidos</h1>
      {lista.length === 0 ? (
        <EmptyState
          title="Nenhum pedido ainda"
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
    </section>
  );
}
