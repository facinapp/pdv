import { useState } from "preact/hooks";
import { api, mensagemErro, type Cliente } from "../api";
import { useAsync } from "./use-async";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function MensagemFormView({ onSaved }: { onSaved: () => void }) {
  const { data, erro, loading, reload } = useAsync("mensagem-clientes", () =>
    api<{ clientes: Cliente[] }>("GET", "/api/owner/clientes"),
  );
  const [titulo, setTitulo] = useState("");
  const [mensagem, setMensagem] = useState("Oi, {nome}! ");
  const [clienteId, setClienteId] = useState("0");
  const [erroForm, setErroForm] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setErroForm("");
    setSalvando(true);
    try {
      await api("POST", "/api/mensagens", {
        titulo,
        mensagem,
        cliente_id: Number(clienteId) || 0,
      });
      onSaved();
    } catch (e) {
      setErroForm(mensagemErro(e, "Não foi possível guardar a mensagem."));
    } finally {
      setSalvando(false);
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível carregar os clientes."} onRetry={reload} />;

  return (
    <section class="stack">
      <h1>Nova mensagem</h1>
      <p class="meta">Use {"{nome}"} para o primeiro nome. O envio é no seu WhatsApp, sem disparo automático.</p>
      <div>
        <label class="label">Título</label>
        <input class="field" value={titulo} onInput={(e) => setTitulo((e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Texto</label>
        <textarea class="field" style={{ height: 120, paddingTop: 14 }} value={mensagem} onInput={(e) => setMensagem((e.target as HTMLTextAreaElement).value)} />
      </div>
      <div>
        <label class="label">Para quem</label>
        <select class="field" value={clienteId} onChange={(e) => setClienteId((e.target as HTMLSelectElement).value)}>
          <option value="0">Todos que aceitam WhatsApp</option>
          {data.clientes.map((c) => (
            <option key={c.id} value={String(c.id)}>{c.name}</option>
          ))}
        </select>
      </div>
      {erroForm ? <p class="banner banner-erro" role="alert">{erroForm}</p> : null}
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Guardando…" : "Guardar mensagem"}
      </button>
    </section>
  );
}
