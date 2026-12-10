import { useState } from "preact/hooks";
import { api, mensagemErro, type FilaItem } from "../api";
import type { Go } from "../screens";
import { useAsync } from "./use-async";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function LembretesView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("lembretes", () =>
    api<{ fila: FilaItem[] }>("GET", "/api/lembretes"),
  );
  const [acaoErro, setAcaoErro] = useState("");

  async function marcar(id: number) {
    setAcaoErro("");
    try {
      await api("POST", `/api/lembretes/${id}/enviado`);
      reload();
    } catch (e) {
      setAcaoErro(mensagemErro(e, "Não foi possível marcar como enviado."));
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os lembretes."} onRetry={reload} />;

  const pendentes = data.fila.filter((i) => i.status === "pendente");
  return (
    <section>
      <h1>Lembretes</h1>
      <p class="meta" style={{ marginTop: -8, marginBottom: 16 }}>
        Confirmação de pedido para você enviar no WhatsApp do celular. Nada dispara sozinho.
      </p>
      {acaoErro ? <p class="banner banner-erro" role="alert">{acaoErro}</p> : null}
      {pendentes.length === 0 ? (
        <EmptyState
          title="Nenhum recado pendente"
          hint="Quando um pedido entra, a confirmação aparece aqui para você mandar no WhatsApp."
          action="Ver pedidos"
          onAction={() => go({ id: "pedidos" })}
        />
      ) : (
        <ul class="lista" style={{ marginTop: 0 }}>
          {pendentes.map((item) => (
            <li key={item.id}>
              <Card>
                <p style={{ margin: 0, fontWeight: 650 }}>{item.cliente_name} · {item.identifier}</p>
                <p class="meta">{item.mensagem}</p>
                {item.whatsapp_link ? (
                  <a
                    class="btn-primary gap-top"
                    style={{ textDecoration: "none" }}
                    href={item.whatsapp_link}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => marcar(item.id)}
                  >
                    Enviar no WhatsApp
                  </a>
                ) : (
                  <p class="meta">Telefone sem WhatsApp.</p>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
