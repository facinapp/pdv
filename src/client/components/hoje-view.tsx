import { api, type FilaItem, type PlanoPainel, type Resumo } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { formaLabel } from "../labels";
import { useAsync } from "./use-async";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";
import { Card, CardButton } from "./ui/card";
import { UsoPlano } from "./uso-plano";

export function HojeView({ go }: { go: Go }) {
  const { data, erro, loading, reload } = useAsync("hoje", async () => {
    const [resumo, fila, plano] = await Promise.all([
      api<Resumo>("GET", "/api/owner/resumo"),
      api<{ fila: FilaItem[] }>("GET", "/api/lembretes"),
      api<PlanoPainel>("GET", "/api/owner/plano"),
    ]);
    return { resumo, plano, pendentes: fila.fila.filter((i) => i.status === "pendente").length };
  });

  if (loading) return <Skeleton rows={4} />;
  if (erro || !data) return <ErrorState message={erro || "Não foi possível abrir o dia."} onRetry={reload} />;

  const r = data.resumo;
  const formas = Object.entries(r.por_forma).filter(([, v]) => Number(v) !== 0);

  return (
    <section>
      <h1>Hoje</h1>
      {data.plano.aviso ? <p class={data.plano.bloqueado ? "banner banner-erro" : "banner banner-aviso"} role="status">{data.plano.aviso}</p> : null}
      <UsoPlano plano={data.plano} onAbrir={() => go({ id: "plano" })} />
      <div class="gap-top">
      <Card>
        <p class="kicker">Caixa do dia</p>
        <p class="valor font-mono">{formatBRL(r.caixa_total)}</p>
      </Card>
      </div>
      <div class="grade gap-top">
        <Card>
          <p class="kicker">Vendas</p>
          <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>{r.vendas}</p>
        </Card>
        <Card>
          <p class="kicker">Pedidos abertos</p>
          <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>{r.pedidos_abertos}</p>
        </Card>
        <Card>
          <p class="kicker">No balcão</p>
          <p class="valor font-mono" style={{ fontSize: "1.15rem" }}>{formatBRL(r.receita_vendas)}</p>
        </Card>
        <Card>
          <p class="kicker">Estoque baixo</p>
          <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>{r.estoque_baixo}</p>
        </Card>
      </div>

      {formas.length > 0 ? (
        <div class="stack gap-top">
          {formas.map(([k, v]) => (
            <div key={k} class="entre">
              <span>{formaLabel(k)}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(Number(v))}</span>
            </div>
          ))}
        </div>
      ) : null}

      <div class="lista">
        {data.pendentes > 0 ? (
          <li>
            <CardButton onClick={() => go({ id: "lembretes" })}>
              <p style={{ margin: 0, fontWeight: 650 }}>Confirmar no WhatsApp</p>
              <p class="meta">{data.pendentes === 1 ? "1 recado esperando" : `${data.pendentes} recados esperando`}</p>
            </CardButton>
          </li>
        ) : null}
        {r.pedidos_abertos > 0 ? (
          <li>
            <CardButton onClick={() => go({ id: "pedidos" })}>
              <p style={{ margin: 0, fontWeight: 650 }}>Pedidos na fila</p>
              <p class="meta">Abrir, preparar e entregar</p>
            </CardButton>
          </li>
        ) : null}
        {r.estoque_baixo > 0 ? (
          <li>
            <CardButton onClick={() => go({ id: "produtos" })}>
              <p style={{ margin: 0, fontWeight: 650 }}>Produtos no fim</p>
              <p class="meta">Olhar o estoque antes de faltar</p>
            </CardButton>
          </li>
        ) : null}
      </div>
    </section>
  );
}
