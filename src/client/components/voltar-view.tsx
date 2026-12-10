import { api, type RetornoItem } from "../api";
import type { Go } from "../screens";
import { useAsync } from "./use-async";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function VoltarView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("voltar", () =>
    api<{ lista: RetornoItem[]; retorno_dias: number }>("GET", "/api/retencao/retorno"),
  );
  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar a lista."} onRetry={reload} />;

  return (
    <section>
      <h1>Hora de voltar</h1>
      <p class="meta" style={{ marginTop: -8, marginBottom: 16 }}>
        Clientes sem compra há {data.retorno_dias} dias ou mais.
      </p>
      {data.lista.length === 0 ? (
        <EmptyState
          title="Ninguém para chamar agora"
          hint="Quando um cliente ficar um tempo sem comprar, o nome aparece aqui com a mensagem pronta."
          action="Ajustar os dias"
          onAction={() => go({ id: "ajustes" })}
        />
      ) : (
        <ul class="lista" style={{ marginTop: 0 }}>
          {data.lista.map((r, i) => (
            <li key={`${r.cliente_phone}-${i}`}>
              <Card>
                <p style={{ margin: 0, fontWeight: 650 }}>{r.cliente_name}</p>
                <p class="meta">{r.dias_sem_visita} dias sem compra</p>
                <p class="meta">{r.mensagem}</p>
                {r.whatsapp_link ? (
                  <a class="btn-secondary gap-top" style={{ textDecoration: "none" }} href={r.whatsapp_link} target="_blank" rel="noopener noreferrer">
                    Enviar no WhatsApp
                  </a>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
