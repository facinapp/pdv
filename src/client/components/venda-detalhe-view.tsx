import { useState } from "preact/hooks";
import { api, mensagemErro, type VendaDetalhe } from "../api";
import { formatBRL } from "../../shared/format";
import { formaLabel, quando, statusVenda } from "../labels";
import { useAsync } from "./use-async";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function VendaDetalheView({ vendaId }: { vendaId: number }) {
  const { data, erro, loading, reload } = useAsync(`venda-${vendaId}`, () =>
    api<VendaDetalhe>("GET", `/api/owner/vendas/${vendaId}`),
  );
  const [acaoErro, setAcaoErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function cancelar() {
    setAcaoErro("");
    setBusy(true);
    try {
      await api("POST", `/api/owner/vendas/${vendaId}/cancelar`);
      reload();
    } catch (e) {
      setAcaoErro(mensagemErro(e, "Não foi possível cancelar a venda."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Venda não encontrada."} onRetry={reload} />;

  return (
    <section>
      <h1>{data.identifier}</h1>
      <Card>
        <div class="entre">
          <span style={{ fontWeight: 650 }}>{statusVenda(data.status)}</span>
          <span class="font-mono" style={{ fontWeight: 700 }}>{formatBRL(data.total)}</span>
        </div>
        <p class="meta">{formaLabel(data.forma_pagamento)} · {quando(data.created_at)}</p>
        {data.cliente_name ? <p class="meta">{data.cliente_name}{data.cliente_phone ? ` · ${data.cliente_phone}` : ""}</p> : null}
        {data.desconto ? <p class="meta">Desconto {formatBRL(data.desconto)}</p> : null}
        {data.observacoes ? <p class="meta">{data.observacoes}</p> : null}
      </Card>
      <ul class="lista">
        {(data.itens ?? []).map((item) => (
          <li key={item.id} class="entre">
            <span>{item.quantidade}× {item.produto_name}</span>
            <span class="font-mono">{formatBRL(item.preco_unitario * item.quantidade)}</span>
          </li>
        ))}
      </ul>
      {acaoErro ? <p class="banner banner-erro" role="alert">{acaoErro}</p> : null}
      {data.status !== "cancelada" ? (
        <button type="button" class="btn-secondary" disabled={busy} onClick={cancelar}>
          {busy ? "Cancelando…" : "Cancelar venda"}
        </button>
      ) : null}
    </section>
  );
}
