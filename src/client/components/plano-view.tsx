import { useState } from "preact/hooks";
import { api, mensagemErro, type PlanoPainel } from "../api";
import { useAsync } from "./use-async";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";
import { UsoPlano } from "./uso-plano";
import { AssinarThelinkpays, useThelinkpays } from "./assinar-thelinkpays";

export function PlanoView({ onMudou }: { onMudou?: () => void }) {
  const tlp = useThelinkpays();
  const { data, erro, loading, reload, setData } = useAsync("plano", () => api<PlanoPainel>("GET", "/api/owner/plano"));
  const [erroForm, setErroForm] = useState("");
  const [ok, setOk] = useState("");
  const [busy, setBusy] = useState(false);

  async function salvar(body: Record<string, unknown>, mensagem: string) {
    setErroForm("");
    setOk("");
    setBusy(true);
    try {
      const res = await api<{ plano: PlanoPainel }>("POST", "/api/owner/plano", body);
      setData(res.plano);
      setOk(mensagem);
      onMudou?.();
    } catch (e) {
      setErroForm(mensagemErro(e, "Não foi possível anotar o plano."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Skeleton rows={4} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível abrir o plano."} onRetry={reload} />;

  const pessoas = data.usuariosInclusos + data.usuariosExtras;
  return (
    <section class="stack">
      <h1>Plano</h1>
      <UsoPlano plano={data} />
      {data.aviso ? <p class={data.bloqueado ? "banner banner-erro" : "banner banner-aviso"} role="status">{data.aviso}</p> : null}
      <p class="meta">{data.fiscal}</p>

      <div class="card">
        <p class="kicker">Pessoas no painel</p>
        <p style={{ margin: "6px 0 0", fontWeight: 650 }}>
          {data.plano === "pago" ? "Dono e caixa inclusos" : "1 pessoa no grátis"}
        </p>
        <p class="meta">
          Combinado: {pessoas} {pessoas === 1 ? "pessoa" : "pessoas"}
          {data.usuariosExtras > 0 ? `, com ${data.usuariosExtras} extra` : ""}.
          {data.pontosExtras > 0 ? ` Segundo ponto anotado.` : ""}
        </p>
        <p class="meta">A entrada continua na conta do dono. A anotação não cria senha nova e não cobra ninguém.</p>
      </div>

      {!tlp?.ligado && (<>
      <div class="card proposta">
        <p class="kicker">{data.proposta.aviso}</p>
        <p style={{ margin: "8px 0 0", fontWeight: 650 }}>Plano pago {data.proposta.mensal} por mês</p>
        <p class="meta">No ano, a proposta fica {data.proposta.anualPorMes} por mês.</p>
        <p class="meta">Usuário extra {data.proposta.usuarioExtra} por mês. Segundo ponto {data.proposta.pontoExtra} por mês.</p>
        <p class="meta">Vendas não têm teto. O grátis cabe 100 produtos ativos no catálogo.</p>
      </div>
      </>)}
<AssinarThelinkpays estado={tlp} />
      {erroForm ? <p class="banner banner-erro" role="alert">{erroForm}</p> : null}
      {ok ? <p class="banner banner-ok">{ok}</p> : null}

      {!tlp?.ligado && (<>
      {data.plano === "gratis" ? (
        <div class="duo">
          <button type="button" class="btn-primary" disabled={busy} onClick={() => salvar({ plano: "pago", ciclo: "mensal" }, "Plano pago anotado, sem cobrança.")}>
            Anotar mês
          </button>
          <button type="button" class="btn-secondary" disabled={busy} onClick={() => salvar({ plano: "pago", ciclo: "anual" }, "Plano pago anual anotado, sem cobrança.")}>
            Anotar ano
          </button>
        </div>
      ) : (
        <button type="button" class="btn-secondary" disabled={busy} onClick={() => salvar({ plano: "gratis", ciclo: "" }, "Voltou para o grátis.")}>
          Voltar ao grátis
        </button>
      )}

      <div class="duo">
        <button
          type="button"
          class="choice"
          disabled={busy}
          onClick={() => salvar(
            { usuariosExtras: data.usuariosExtras > 0 ? 0 : 1 },
            data.usuariosExtras > 0 ? "Usuário extra retirado." : "Usuário extra anotado.",
          )}
        >
          {data.usuariosExtras > 0 ? "Tirar extra" : "Anotar extra"}
        </button>
        <button
          type="button"
          class="choice"
          disabled={busy}
          onClick={() => salvar(
            { pontosExtras: data.pontosExtras > 0 ? 0 : 1 },
            data.pontosExtras > 0 ? "Segundo ponto retirado." : "Segundo ponto anotado.",
          )}
        >
          {data.pontosExtras > 0 ? "Tirar ponto" : "2º ponto"}
        </button>
      </div>
      </>)}
    </section>
  );
}
