import { api, type Venda } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { formaLabel, quando, statusVenda } from "../labels";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function VendasView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("vendas", () =>
    api<{ vendas: Venda[] }>("GET", "/api/owner/vendas"),
  );
  if (loading) return <Skeleton rows={4} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar as vendas."} onRetry={reload} />;
  const lista = data.vendas;
  return (
    <section>
      <h1>Vendas</h1>
      {lista.length === 0 ? (
        <EmptyState
          title="Nenhuma venda ainda"
          hint="O que você fecha no balcão fica registrado aqui, com pagamento e estoque."
          action="Fazer uma venda"
          onAction={() => go({ id: "vender" })}
        />
      ) : (
        <>
          <button type="button" class="btn-primary" onClick={() => go({ id: "vender" })}>Nova venda</button>
          <ul class="lista">
            {lista.map((v) => (
              <li key={v.id}>
                <CardButton onClick={() => go({ id: "venda", vendaId: v.id })}>
                  <div class="entre">
                    <span style={{ fontWeight: 650 }}>{v.identifier}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(v.total)}</span>
                  </div>
                  <p class="meta">
                    {statusVenda(v.status)} · {formaLabel(v.forma_pagamento)}
                    {v.cliente_name ? ` · ${v.cliente_name}` : ""}
                  </p>
                  <p class="meta">{quando(v.created_at)}</p>
                </CardButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
