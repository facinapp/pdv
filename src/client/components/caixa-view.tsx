import { useState } from "preact/hooks";
import { api, mensagemErro, type CaixaDia, type PlanoPainel } from "../api";
import { formatBRL, formatISODateBR } from "../../shared/format";
import { formaLabel, quando } from "../labels";
import { useAsync } from "./use-async";
import { Card } from "./ui/card";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";
import { RecursoPago } from "./recurso-pago";
import type { Go } from "../screens";

interface Periodo {
  total: number;
  comparativo: number;
  porForma: Record<string, number>;
  dias: { dia: string; total: number }[];
}

export function CaixaView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("caixa", () => api<CaixaDia>("GET", "/api/owner/caixa"));
  const plano = useAsync("caixa-plano", () => api<PlanoPainel>("GET", "/api/owner/plano"));
  const periodo = useAsync(plano.data?.plano === "pago" ? "caixa-periodo" : "caixa-off", async () => {
    if (plano.data?.plano !== "pago") return null;
    return api<Periodo>("GET", "/api/owner/caixa/periodo");
  });
  const [tipo, setTipo] = useState<"entrada" | "saida">("entrada");
  const [valor, setValor] = useState("");
  const [forma, setForma] = useState("dinheiro");
  const [descricao, setDescricao] = useState("");
  const [erroForm, setErroForm] = useState("");
  const [ok, setOk] = useState("");
  const [salvando, setSalvando] = useState(false);

  async function lancar() {
    setErroForm("");
    setOk("");
    setSalvando(true);
    try {
      await api("POST", "/api/owner/caixa", {
        tipo,
        valor: Number(valor.replace(",", ".")),
        forma_pagamento: forma,
        descricao,
      });
      setValor("");
      setDescricao("");
      setOk(tipo === "saida" ? "Saída lançada." : "Entrada lançada.");
      reload();
    } catch (e) {
      setErroForm(mensagemErro(e, "Não foi possível lançar."));
    } finally {
      setSalvando(false);
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível abrir o caixa."} onRetry={reload} />;

  const formas = Object.entries(data.por_forma);
  return (
    <section>
      <h1>Caixa</h1>
      <Card>
        <p class="kicker">Saldo do dia</p>
        <p class="valor font-mono">{formatBRL(data.total)}</p>
        <p class="meta">Entrou {formatBRL(data.entradas)} · saiu {formatBRL(data.saidas)}</p>
      </Card>
      <div class="stack gap-top">
        {formas.map(([k, v]) => (
          <div key={k} class="entre">
            <span>{formaLabel(k)}</span>
            <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(Number(v))}</span>
          </div>
        ))}
      </div>

      <h2 style={{ fontSize: "1.15rem", margin: "24px 0 12px" }}>Lançar</h2>
      <div class="pay" style={{ marginBottom: 12 }}>
        <button type="button" class="choice" aria-pressed={tipo === "entrada"} onClick={() => setTipo("entrada")}>Entrada</button>
        <button type="button" class="choice" aria-pressed={tipo === "saida"} onClick={() => setTipo("saida")}>Saída</button>
      </div>
      <label class="label" htmlFor="caixa-valor">Valor</label>
      <input id="caixa-valor" class="field font-mono" inputMode="decimal" value={valor} onInput={(e) => setValor((e.target as HTMLInputElement).value)} />
      <label class="label gap-top">Forma</label>
      <div class="pay">
        {(["pix", "dinheiro", "cartao"] as const).map((id) => (
          <button key={id} type="button" class="choice" aria-pressed={forma === id} onClick={() => setForma(id)}>{formaLabel(id)}</button>
        ))}
      </div>
      <label class="label gap-top">Descrição</label>
      <input class="field" value={descricao} placeholder="Troco, compra de gelo, sangria" onInput={(e) => setDescricao((e.target as HTMLInputElement).value)} />
      {erroForm ? <p class="banner banner-erro gap-top" role="alert">{erroForm}</p> : null}
      {ok ? <p class="banner banner-ok gap-top">{ok}</p> : null}
      <button type="button" class="btn-primary gap-top" disabled={salvando} onClick={lancar}>
        {salvando ? "Lançando…" : "Lançar no caixa"}
      </button>

      <h2 style={{ fontSize: "1.15rem", margin: "28px 0 12px" }}>Movimentos</h2>
      {data.movimentos.length === 0 ? (
        <EmptyState
          title="Nenhum lançamento hoje"
          hint="Vendas e pedidos entram sozinhos. Use o lançamento para troco, sangria ou uma despesa do dia."
          action="Lançar no caixa"
          onAction={() => document.getElementById("caixa-valor")?.focus()}
        />
      ) : (
        <ul class="lista" style={{ marginTop: 0 }}>
          {data.movimentos.map((m) => (
            <li key={m.id} class="card">
              <div class="entre">
                <span style={{ fontWeight: 650 }}>{m.descricao || (m.tipo === "saida" ? "Saída" : "Entrada")}</span>
                <span class="font-mono" style={{ fontWeight: 700, color: m.tipo === "saida" ? "var(--color-error-text)" : "var(--color-text-primary)" }}>
                  {m.tipo === "saida" ? "−" : "+"}{formatBRL(m.valor)}
                </span>
              </div>
              <p class="meta">{formaLabel(m.forma_pagamento)} · {quando(m.created_at)}</p>
            </li>
          ))}
        </ul>
      )}

      <h2 style={{ fontSize: "1.15rem", margin: "28px 0 12px" }}>Outros dias</h2>
      {plano.data?.plano !== "pago" ? (
        <RecursoPago
          titulo="Caixa de vários dias"
          texto="O caixa de hoje fica livre. A soma do mês, a comparação entre dias e o resumo por forma além de hoje ficam no plano pago."
          onPlano={() => go({ id: "plano" })}
        />
      ) : periodo.erro ? (
        <p class="meta">{periodo.erro}</p>
      ) : periodo.loading || !periodo.data ? (
        <Skeleton rows={2} />
      ) : (
        <div class="card">
          <p class="kicker">Soma do mês</p>
          <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>{formatBRL(periodo.data.total)}</p>
          <p class="meta">
            Último dia menos o primeiro: {formatBRL(periodo.data.comparativo)}
          </p>
          <ul class="lista">
            {periodo.data.dias.filter((d) => d.total !== 0).map((d) => (
              <li key={d.dia} class="entre">
                <span>{formatISODateBR(d.dia)}</span>
                <span class="font-mono">{formatBRL(d.total)}</span>
              </li>
            ))}
          </ul>
          {periodo.data.dias.every((d) => d.total === 0) ? <p class="meta">Nenhum movimento neste mês.</p> : null}
        </div>
      )}
    </section>
  );
}
