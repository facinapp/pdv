import { api, type Mensagem } from "../api";
import type { Go } from "../screens";
import { quando } from "../labels";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function MensagensView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("mensagens", () =>
    api<{ mensagens: Mensagem[] }>("GET", "/api/mensagens"),
  );
  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar as mensagens."} onRetry={reload} />;
  const lista = data.mensagens;
  return (
    <section>
      <h1>Mensagens</h1>
      {lista.length === 0 ? (
        <EmptyState
          title="Nenhuma mensagem ainda"
          hint="Escreva um recado com {nome}. Você envia no WhatsApp, um cliente por vez."
          action="Nova mensagem"
          onAction={() => go({ id: "mensagem-nova" })}
        />
      ) : (
        <>
          <button type="button" class="btn-primary" onClick={() => go({ id: "mensagem-nova" })}>Nova mensagem</button>
          <ul class="lista">
            {lista.map((m) => (
              <li key={m.id}>
                <CardButton onClick={() => go({ id: "mensagem", mensagemId: m.id })}>
                  <p style={{ margin: 0, fontWeight: 650 }}>{m.titulo}</p>
                  <p class="meta">{quando(m.created_at)} · {m.enviados ?? 0} de {m.envios ?? 0} enviados</p>
                </CardButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
