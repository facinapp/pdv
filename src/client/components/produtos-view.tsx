import { api, type Produto } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function ProdutosView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("produtos", () =>
    api<{ produtos: Produto[] }>("GET", "/api/owner/produtos"),
  );
  if (loading) return <Skeleton rows={5} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os produtos."} onRetry={reload} />;
  const lista = data.produtos;
  return (
    <section>
      <h1>Produtos</h1>
      {lista.length === 0 ? (
        <EmptyState
          title="Nenhum produto ainda"
          hint="O que você vende aparece no balcão e no cardápio."
          action="Cadastrar produto"
          onAction={() => go({ id: "produto-novo" })}
        />
      ) : (
        <>
          <button type="button" class="btn-primary" onClick={() => go({ id: "produto-novo" })}>Novo produto</button>
          <ul class="lista">
            {lista.map((p) => (
              <li key={p.id}>
                <CardButton onClick={() => go({ id: "produto", produtoId: p.id })}>
                  <div class="entre">
                    <span style={{ fontWeight: 650 }}>{p.name}</span>
                    <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(p.price)}</span>
                  </div>
                  <p class="meta">
                    {p.category || "Sem categoria"} · estoque {p.stock}
                    {p.stock <= p.estoque_minimo ? " · baixo" : ""}
                    {p.ativo ? "" : " · pausado"}
                  </p>
                </CardButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
