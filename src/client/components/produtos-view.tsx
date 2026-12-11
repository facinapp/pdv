import { api, type PlanoPainel, type Produto } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";
import { RecursoPago } from "./recurso-pago";

export function ProdutosView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("produtos", () =>
    api<{ produtos: Produto[] }>("GET", "/api/owner/produtos"),
  );
  const plano = useAsync("produtos-plano", () => api<PlanoPainel>("GET", "/api/owner/plano"));
  const compras = useAsync(plano.data?.plano === "pago" ? "lista-compras" : "lista-off", async () => {
    if (plano.data?.plano !== "pago") return null;
    return api<{ itens: { id: number; name: string; stock: number; giro: number; comprar: number }[] }>("GET", "/api/owner/produtos/lista-compras");
  });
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
      <h2 style={{ fontSize: "1.15rem", margin: "24px 0 12px" }}>Lista de compras</h2>
      {!plano.data ? null : plano.data.plano !== "pago" ? (
        <RecursoPago
          titulo="O que comprar"
          texto="O aviso de estoque baixo continua no grátis. A lista sugerida, pelo que saiu no mês, fica no plano pago."
          onPlano={() => go({ id: "plano" })}
        />
      ) : !compras.data ? (
        <Skeleton rows={2} />
      ) : compras.data.itens.length === 0 ? (
        <p class="meta">Nenhum item pedindo reposição pelo giro dos últimos 30 dias.</p>
      ) : (
        <ul class="lista" style={{ marginTop: 0 }}>
          {compras.data.itens.map((item) => (
            <li key={item.id} class="card">
              <div class="entre">
                <span style={{ fontWeight: 650 }}>{item.name}</span>
                <span class="font-mono">comprar {item.comprar}</span>
              </div>
              <p class="meta">Estoque {item.stock} · saiu {item.giro} no último mês</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
