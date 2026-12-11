import type { PlanoPainel } from "../api";

export function UsoPlano({ plano, onAbrir }: { plano: PlanoPainel; onAbrir?: () => void }) {
  const pct = plano.ilimitado ? 0 : Math.min(100, Math.round((plano.uso / Math.max(plano.teto, 1)) * 100));
  const tom = plano.bloqueado ? "uso-barra bloqueado" : plano.emCarencia ? "uso-barra aviso" : "uso-barra";
  return (
    <div class="card">
      <div class="entre">
        <p class="kicker">{plano.plano === "pago" ? "Plano pago" : "Plano grátis"}</p>
        <p class="kicker">{plano.mes.split("-").reverse().join("/")}</p>
      </div>
      <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>
        {plano.ilimitado ? plano.uso : `${plano.uso} de ${plano.teto}`}
      </p>
      <p class="meta">{plano.ilimitado ? "Produtos novos neste mês, sem teto." : "Produtos novos neste mês."}</p>
      {plano.ilimitado ? null : (
        <div class="uso-trilho" aria-hidden="true">
          <div class={tom} style={{ width: `${pct}%` }} />
        </div>
      )}
      {onAbrir ? (
        <button type="button" class="linkish" style={{ justifyContent: "flex-start", paddingLeft: 0 }} onClick={onAbrir}>
          Ver o plano
        </button>
      ) : null}
    </div>
  );
}
