import { useEffect, useState } from "preact/hooks";
import { api, getTenant, mensagemErro, type Ajustes } from "../api";
import { formatPhoneBR } from "../../shared/format";
import { useAsync } from "./use-async";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function AjustesView({ onSair }: { onSair: () => void }) {
  const { data, erro, loading, reload } = useAsync("ajustes", () => api<Ajustes>("GET", "/api/settings"));
  const [form, setForm] = useState<Ajustes | null>(null);
  const [erroForm, setErroForm] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);
  const tenant = getTenant() || "default";

  useEffect(() => {
    if (data) setForm(data);
  }, [data]);

  async function salvar() {
    if (!form) return;
    setErroForm("");
    setOk("");
    setSalvando(true);
    try {
      const res = await api<{ settings: Ajustes }>("PUT", "/api/settings", {
        nome: form.nome,
        whatsapp: form.whatsapp,
        endereco: form.endereco,
        retorno_dias: Number(form.retorno_dias),
        estoque_minimo_padrao: Number(form.estoque_minimo_padrao),
      });
      setForm(res.settings);
      setOk("Ajustes salvos.");
    } catch (e) {
      setErroForm(mensagemErro(e, "Não foi possível salvar."));
    } finally {
      setSalvando(false);
    }
  }

  if (loading || !form) {
    if (erro) return <ErrorState message={erro} onRetry={reload} />;
    return <Skeleton rows={4} />;
  }

  return (
    <section class="stack">
      <h1>Ajustes</h1>
      <div>
        <label class="label">Nome da loja</label>
        <input class="field" value={form.nome} onInput={(e) => setForm({ ...form, nome: (e.target as HTMLInputElement).value })} />
      </div>
      <div>
        <label class="label">WhatsApp</label>
        <input class="field font-mono" inputMode="tel" value={form.whatsapp} onInput={(e) => setForm({ ...form, whatsapp: formatPhoneBR((e.target as HTMLInputElement).value) })} />
      </div>
      <div>
        <label class="label">Endereço</label>
        <input class="field" value={form.endereco} onInput={(e) => setForm({ ...form, endereco: (e.target as HTMLInputElement).value })} />
      </div>
      <div>
        <label class="label">Dias sem compra para a hora de voltar</label>
        <input class="field font-mono" inputMode="numeric" value={String(form.retorno_dias)} onInput={(e) => setForm({ ...form, retorno_dias: Number((e.target as HTMLInputElement).value) })} />
      </div>
      <div>
        <label class="label">Estoque mínimo dos produtos novos</label>
        <input class="field font-mono" inputMode="numeric" value={String(form.estoque_minimo_padrao)} onInput={(e) => setForm({ ...form, estoque_minimo_padrao: Number((e.target as HTMLInputElement).value) })} />
      </div>
      <p class="meta">Cardápio da loja: <a href={`/p/${tenant}`} style={{ color: "var(--color-brand)" }}>/p/{tenant}</a></p>
      {erroForm ? <p class="banner banner-erro" role="alert">{erroForm}</p> : null}
      {ok ? <p class="banner banner-ok">{ok}</p> : null}
      <button type="button" class="btn-primary" disabled={salvando} onClick={salvar}>
        {salvando ? "Salvando…" : "Salvar ajustes"}
      </button>
      <button type="button" class="btn-secondary" onClick={onSair}>Sair</button>
    </section>
  );
}
