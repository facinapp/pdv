import { useState } from "preact/hooks";
import { api, mensagemErro, type ClienteDetalhe } from "../api";
import type { Go } from "../screens";
import { formatBRL } from "../../shared/format";
import { quando, statusPedido, statusVenda } from "../labels";
import { useAsync } from "./use-async";
import { Card, CardButton } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function ClienteDetalheView({ clienteId, go }: { clienteId: number; go: Go }) {
  const { data, erro, loading, reload, setData } = useAsync(`cliente-${clienteId}`, () =>
    api<ClienteDetalhe>("GET", `/api/owner/clientes/${clienteId}`),
  );
  const [acaoErro, setAcaoErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function optOut(nao: boolean) {
    setAcaoErro("");
    setBusy(true);
    try {
      await api("PATCH", `/api/owner/clientes/${clienteId}/opt-out`, { nao_receber_whatsapp: nao });
      setData((atual) => atual ? { ...atual, nao_receber_whatsapp: nao ? 1 : 0 } : atual);
    } catch (e) {
      setAcaoErro(mensagemErro(e, "Não foi possível atualizar."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Cliente não encontrado."} onRetry={reload} />;

  const silencio = data.nao_receber_whatsapp === 1;
  return (
    <section>
      <h1>{data.name}</h1>
      <Card>
        <p class="kicker">Telefone</p>
        <p class="font-mono" style={{ margin: "4px 0 0", fontWeight: 700 }}>{data.phone}</p>
      </Card>
      {acaoErro ? <p class="banner banner-erro gap-top" role="alert">{acaoErro}</p> : null}
      <button type="button" class="btn-secondary gap-top" disabled={busy} onClick={() => optOut(!silencio)}>
        {silencio ? "Voltar a receber WhatsApp" : "Não receber WhatsApp"}
      </button>

      <h2 style={{ fontSize: "1.15rem", margin: "24px 0 0" }}>Pedidos</h2>
      {(data.pedidos ?? []).length === 0 ? <p class="meta">Nenhum pedido deste cliente.</p> : (
        <ul class="lista">
          {data.pedidos.map((p) => (
            <li key={p.id}>
              <CardButton onClick={() => go({ id: "pedido", pedidoId: p.id })}>
                <div class="entre">
                  <span style={{ fontWeight: 650 }}>{p.identifier}</span>
                  <span class="font-mono">{formatBRL(p.total)}</span>
                </div>
                <p class="meta">{statusPedido(p.status)} · {quando(p.created_at)}</p>
              </CardButton>
            </li>
          ))}
        </ul>
      )}

      <h2 style={{ fontSize: "1.15rem", margin: "24px 0 0" }}>Vendas</h2>
      {(data.vendas ?? []).length === 0 ? <p class="meta">Nenhuma venda no balcão.</p> : (
        <ul class="lista">
          {data.vendas.map((v) => (
            <li key={v.id}>
              <CardButton onClick={() => go({ id: "venda", vendaId: v.id })}>
                <div class="entre">
                  <span style={{ fontWeight: 650 }}>{v.identifier}</span>
                  <span class="font-mono">{formatBRL(v.total)}</span>
                </div>
                <p class="meta">{statusVenda(v.status)} · {quando(v.created_at)}</p>
              </CardButton>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
