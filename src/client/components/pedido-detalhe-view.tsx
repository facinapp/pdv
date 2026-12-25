import { useState } from "preact/hooks";
import { api, mensagemErro, type PedidoDetalhe } from "../api";
import { formatBRL } from "../../shared/format";
import { formaLabel, pillPedido, quando, statusPedido } from "../labels";
import { useAsync } from "./use-async";
import { Card } from "./ui/card";
import { ErrorState } from "./ui/error-state";
import { Skeleton } from "./ui/skeleton";

export function PedidoDetalheView({ pedidoId }: { pedidoId: number }) {
  const { data, erro, loading, reload } = useAsync(`pedido-${pedidoId}`, () =>
    api<PedidoDetalhe>("GET", `/api/owner/pedidos/${pedidoId}`),
  );
  const [acaoErro, setAcaoErro] = useState("");
  const [busy, setBusy] = useState(false);

  async function mudar(status: string) {
    if (!data) return;
    setAcaoErro("");
    setBusy(true);
    try {
      const body: Record<string, string> = { status };
      if (status === "entregue") body.forma_pagamento = data.forma_pagamento || "pix";
      await api("PATCH", `/api/owner/pedidos/${pedidoId}/status`, body);
      reload();
    } catch (e) {
      setAcaoErro(mensagemErro(e, "Não foi possível atualizar o pedido."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Skeleton rows={3} />;
  if (erro || !data) return <ErrorState message={erro || "Pedido não encontrado."} onRetry={reload} />;

  const aberto = ["aberto", "preparo", "pronto"].includes(data.status);
  return (
    <section>
      <h1>{data.identifier}</h1>
      <Card>
        <div class="entre">
          <span style={{ fontWeight: 650 }}>{data.cliente_nome}</span>
          <span class={pillPedido(data.status)}>{statusPedido(data.status)}</span>
        </div>
        <p class="meta">{data.cliente_telefone}</p>
        <p class="meta">{data.tipo === "entrega" ? "Entrega" : "Retirada"}{data.endereco ? ` · ${data.endereco}` : ""}</p>
        <p class="meta">{quando(data.created_at)} · {formaLabel(data.forma_pagamento)}</p>
        {data.observacoes ? <p class="meta">{data.observacoes}</p> : null}
      </Card>
      <ul class="lista">
        {(data.itens ?? []).map((item) => (
          <li key={item.id} class="entre">
            <span>{item.quantidade}× {item.nome}</span>
            <span class="font-mono">{formatBRL(item.preco_unitario * item.quantidade)}</span>
          </li>
        ))}
      </ul>
      <p class="valor font-mono" style={{ fontSize: "1.5rem" }}>{formatBRL(data.total)}</p>
      {acaoErro ? <p class="banner banner-erro" role="alert">{acaoErro}</p> : null}
      <div class="stack">
        {data.status === "aberto" ? (
          <>
            <p class="meta">Confirmar baixa o estoque e põe a mensagem "pedido confirmado" na fila do WhatsApp. Pedido que você não reconhece, cancele.</p>
            <button type="button" class="btn-primary" disabled={busy} onClick={() => mudar("preparo")}>Confirmar pedido</button>
          </>
        ) : null}
        {data.status === "preparo" ? <button type="button" class="btn-primary" disabled={busy} onClick={() => mudar("pronto")}>Marcar pronto</button> : null}
        {data.status === "pronto" ? <button type="button" class="btn-primary" disabled={busy} onClick={() => mudar("entregue")}>Entregar</button> : null}
        {aberto ? <button type="button" class="btn-secondary" disabled={busy} onClick={() => mudar("cancelado")}>Cancelar pedido</button> : null}
      </div>
    </section>
  );
}
