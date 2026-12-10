import { useState } from "preact/hooks";
import { api, mensagemErro, type MensagemEnvio } from "../api";
import { useAsync } from "./use-async";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

interface Detalhe {
  titulo: string;
  mensagem: string;
  envios: MensagemEnvio[];
}

export function MensagemDetalheView({ mensagemId, onDeleted }: { mensagemId: number; onDeleted: () => void }) {
  const { data, erro, loading, reload } = useAsync(`mensagem-${mensagemId}`, () =>
    api<Detalhe>("GET", `/api/mensagens/${mensagemId}`),
  );
  const [acaoErro, setAcaoErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function marcar(envioId: number) {
    setAcaoErro("");
    try {
      await api("POST", `/api/mensagens/${mensagemId}/envios/${envioId}/enviado`);
      reload();
    } catch (e) {
      setAcaoErro(mensagemErro(e, "Não foi possível marcar como enviado."));
    }
  }

  async function apagar() {
    setAcaoErro("");
    setBusy(true);
    try {
      await api("DELETE", `/api/mensagens/${mensagemId}`);
      onDeleted();
    } catch (e) {
      setAcaoErro(mensagemErro(e, "Não foi possível apagar."));
      setBusy(false);
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Mensagem não encontrada."} onRetry={reload} />;

  const envios = Array.isArray(data.envios) ? data.envios : [];
  return (
    <section>
      <h1>{data.titulo}</h1>
      <Card>
        <p style={{ margin: 0 }}>{data.mensagem}</p>
      </Card>
      {acaoErro ? <p class="banner banner-erro gap-top" role="alert">{acaoErro}</p> : null}
      <ul class="lista">
        {envios.map((envio) => (
          <li key={envio.id}>
            <Card>
              <p style={{ margin: 0, fontWeight: 650 }}>{envio.cliente_name}</p>
              <p class="meta font-mono">{envio.cliente_phone}</p>
              <p class="meta">{envio.mensagem}</p>
              {envio.status === "enviado" ? (
                <p class="meta">Enviado</p>
              ) : envio.whatsapp_link ? (
                <a
                  class="btn-secondary gap-top"
                  style={{ textDecoration: "none" }}
                  href={envio.whatsapp_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => marcar(envio.id)}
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
      {envios.length === 0 ? <p class="meta">Nenhum cliente nesta mensagem.</p> : null}
      <button type="button" class="btn-secondary gap-top" disabled={busy} onClick={apagar}>
        {busy ? "Apagando…" : "Apagar mensagem"}
      </button>
    </section>
  );
}
