import { api, type Cliente } from "../api";
import type { Go } from "../screens";
import { useAsync } from "./use-async";
import { CardButton } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function ClientesView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("clientes", () =>
    api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"),
  );
  if (loading) return <Skeleton rows={4} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os clientes."} onRetry={reload} />;
  const lista = data.clientes;
  return (
    <section>
      <h1>Clientes</h1>
      {lista.length === 0 ? (
        <EmptyState
          title="Nenhum cliente ainda"
          hint="Quem compra no balcão ou pede no cardápio fica guardado pelo telefone."
          action="Cadastrar cliente"
          onAction={() => go({ id: "cliente-novo" })}
        />
      ) : (
        <>
          <button type="button" class="btn-primary" onClick={() => go({ id: "cliente-novo" })}>Novo cliente</button>
          <ul class="lista">
            {lista.map((c) => (
              <li key={c.id}>
                <CardButton onClick={() => go({ id: "cliente", clienteId: c.id })}>
                  <p style={{ margin: 0, fontWeight: 650 }}>{c.name}</p>
                  <p class="meta font-mono">{c.phone}</p>
                </CardButton>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
