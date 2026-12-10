import { useState } from "preact/hooks";
import { api, mensagemErro } from "../api";
import { formatPhoneBR } from "../../shared/format";

export function ClienteFormView({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function salvar() {
    setErro("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/clientes", { name, phone });
      onSaved();
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível salvar o cliente."));
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section class="stack">
      <h1>Novo cliente</h1>
      <div>
        <label class="label">Nome</label>
        <input class="field" value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
      </div>
      <div>
        <label class="label">Telefone com DDD</label>
        <input class="field font-mono" inputMode="tel" value={phone} onInput={(e) => setPhone(formatPhoneBR((e.target as HTMLInputElement).value))} />
      </div>
      {erro ? <p class="banner banner-erro" role="alert">{erro}</p> : null}
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Salvar cliente"}
      </button>
    </section>
  );
}
