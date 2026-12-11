import { useState } from "preact/hooks";
import { api, type PlanoPainel } from "../api";
import { formatBRL, formatDateBR, formatISODateBR, parseDateBR } from "../../shared/format";
import { useAsync } from "./use-async";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";
import { Card } from "./ui/card";
import { RecursoPago } from "./recurso-pago";
import type { Go } from "../screens";

interface Relatorio {
  de: string;
  ate: string;
  quantidade: number;
  total: number;
  ticketMedio: number;
  dias: { dia: string; quantidade: number; total: number }[];
  maisVendidos: { nome: string; quantidade: number; total: number }[];
}

export function RelatoriosView({ go }: { go: Go }) {
  const plano = useAsync("relatorio-plano", () => api<PlanoPainel>("GET", "/api/owner/plano"));
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const deIso = parseDateBR(de) ?? "";
  const ateIso = parseDateBR(ate) ?? "";
  const chave = plano.data?.plano === "pago" ? `relatorio-${deIso}-${ateIso}` : "relatorio-off";
  const dados = useAsync(chave, async () => {
    if (plano.data?.plano !== "pago") return null;
    const q = new URLSearchParams();
    if (deIso) q.set("de", deIso);
    if (ateIso) q.set("ate", ateIso);
    const sufixo = q.toString() ? `?${q}` : "";
    return api<Relatorio>("GET", `/api/owner/relatorios${sufixo}`);
  });

  if (plano.loading) return <Skeleton rows={3} />;
  if (plano.erro || !plano.data) return <ErrorState message={plano.erro || "Não foi possível abrir os números."} onRetry={plano.reload} />;
  if (plano.data.plano !== "pago") {
    return (
      <section>
        <h1>Números</h1>
        <RecursoPago
          titulo="Números do período"
          texto="No plano pago aparecem o movimento por dia, os produtos que mais saem e o valor médio de cada venda. O caixa de hoje continua aqui no grátis."
          onPlano={() => go({ id: "plano" })}
        />
      </section>
    );
  }
  if (dados.loading) return <Skeleton rows={4} />;
  if (dados.erro || !dados.data) return <ErrorState message={dados.erro || "Não foi possível calcular."} onRetry={dados.reload} />;
  const r = dados.data;

  return (
    <section>
      <h1>Números</h1>
      <div class="pay" style={{ marginBottom: 12 }}>
        <input class="field font-mono" inputMode="numeric" placeholder={formatISODateBR(r.de)} value={de} onInput={(e) => setDe(formatDateBR((e.target as HTMLInputElement).value))} aria-label="Do dia" />
        <input class="field font-mono" inputMode="numeric" placeholder={formatISODateBR(r.ate)} value={ate} onInput={(e) => setAte(formatDateBR((e.target as HTMLInputElement).value))} aria-label="Até o dia" />
      </div>
      <div class="grade">
        <Card>
          <p class="kicker">Vendas e pedidos</p>
          <p class="valor font-mono" style={{ fontSize: "1.35rem" }}>{r.quantidade}</p>
        </Card>
        <Card>
          <p class="kicker">Valor médio</p>
          <p class="valor font-mono" style={{ fontSize: "1.15rem" }}>{formatBRL(r.ticketMedio)}</p>
        </Card>
      </div>
      <Card>
        <p class="kicker">Total do período</p>
        <p class="valor font-mono">{formatBRL(r.total)}</p>
      </Card>
      <h2 style={{ fontSize: "1.15rem", margin: "8px 0 0" }}>Por dia</h2>
      {r.dias.length === 0 ? <p class="meta">Nenhuma venda fechada nem pedido entregue neste período.</p> : (
        <ul class="lista">
          {r.dias.map((dia) => (
            <li key={dia.dia} class="entre">
              <span>{formatISODateBR(dia.dia)} · {dia.quantidade}</span>
              <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(dia.total)}</span>
            </li>
          ))}
        </ul>
      )}
      <h2 style={{ fontSize: "1.15rem", margin: "8px 0 0" }}>O que mais saiu</h2>
      {r.maisVendidos.length === 0 ? <p class="meta">Ainda sem itens neste período.</p> : (
        <ul class="lista">
          {r.maisVendidos.map((item) => (
            <li key={item.nome} class="entre">
              <span>{item.quantidade}× {item.nome}</span>
              <span class="font-mono">{formatBRL(item.total)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
