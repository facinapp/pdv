/**
 * Fila de WhatsApp MANUAL — confirmação de pedido.
 * Nada envia sozinho: o dono toca e abre o wa.me.
 */
import { get, query, run } from "../db.ts";
import { confirmacaoPedidoMessage, waMeLink } from "../../shared/mensagens.ts";

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  janela_min: number | null;
  mensagem: string;
  enviar_apos: string;
  status: string;
  whatsapp_link: string;
}

export async function carregarPedidoFila(tenant: string, pedidoId: number) {
  const row = await get<Record<string, unknown>>(
    `SELECT p.id, p.identifier, p.cliente_id, p.cliente_nome, p.cliente_telefone,
            p.total, p.tipo, p.status, COALESCE(c.nao_receber_whatsapp, 0) as nao_receber_whatsapp
     FROM pedidos p
     LEFT JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.id = ? AND p.tenant_id = ?`,
    [pedidoId, tenant],
  );
  if (!row) return null;
  return {
    id: row.id as number,
    identifier: row.identifier as string,
    cliente_id: row.cliente_id as number,
    cliente_name: (row.cliente_nome as string) || "",
    cliente_phone: (row.cliente_telefone as string) || "",
    total: Number(row.total) || 0,
    tipo: (row.tipo as string) || "retirada",
    status: row.status as string,
    nao_receber_whatsapp: Number(row.nao_receber_whatsapp ?? 0),
  };
}

export async function gerarFilaParaPedido(
  tenant: string,
  shopName: string,
  pedido: NonNullable<Awaited<ReturnType<typeof carregarPedidoFila>>>,
): Promise<number> {
  if (pedido.nao_receber_whatsapp === 1) return 0;
  if (pedido.status === "cancelado" || pedido.status === "entregue") return 0;
  const mensagem = confirmacaoPedidoMessage({
    shopName,
    clientName: pedido.cliente_name,
    identifier: pedido.identifier,
    total: pedido.total,
    tipo: pedido.tipo,
  });
  await run(
    `INSERT OR IGNORE INTO lembretes_fila (tenant_id, pedido_id, tipo, janela_min, mensagem, enviar_apos)
     VALUES (?, ?, 'confirmacao', 0, ?, datetime('now'))`,
    [tenant, pedido.id, mensagem],
  );
  const count = await get<{ count: number }>(
    "SELECT COUNT(*) as count FROM lembretes_fila WHERE tenant_id = ? AND pedido_id = ?",
    [tenant, pedido.id],
  );
  return count?.count ?? 0;
}

export async function cancelarFilaPendente(tenant: string, pedidoId: number): Promise<void> {
  await run(
    "UPDATE lembretes_fila SET status = 'cancelado' WHERE tenant_id = ? AND pedido_id = ? AND status = 'pendente'",
    [tenant, pedidoId],
  );
}

export async function listarFila(tenant: string): Promise<FilaItem[]> {
  const rows = await query<Record<string, unknown>>(
    `SELECT f.id, f.pedido_id, f.tipo, f.janela_min, f.mensagem, f.enviar_apos, f.status,
            p.identifier, p.cliente_id, p.cliente_nome, p.cliente_telefone
     FROM lembretes_fila f
     JOIN pedidos p ON p.id = f.pedido_id AND p.tenant_id = f.tenant_id
     WHERE f.tenant_id = ? AND f.status IN ('pendente', 'enviado')
     ORDER BY f.enviar_apos ASC, f.id ASC`,
    [tenant],
  );
  return rows.map((r) => {
    const mensagem = (r.mensagem as string) || "";
    return {
      id: r.id as number,
      pedido_id: r.pedido_id as number,
      identifier: (r.identifier as string) || "",
      cliente_id: (r.cliente_id as number) ?? 0,
      cliente_name: (r.cliente_nome as string) || "",
      cliente_phone: (r.cliente_telefone as string) || "",
      tipo: (r.tipo as string) || "confirmacao",
      janela_min: (r.janela_min as number | null) ?? null,
      mensagem,
      enviar_apos: (r.enviar_apos as string) || "",
      status: (r.status as string) || "pendente",
      whatsapp_link: waMeLink((r.cliente_telefone as string) || "", mensagem),
    };
  });
}

export async function marcarFilaEnviada(tenant: string, filaId: number): Promise<boolean> {
  const row = await get<{ id: number; pedido_id: number; tipo: string }>(
    "SELECT id, pedido_id, tipo FROM lembretes_fila WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  if (!row) return false;
  await run(
    "UPDATE lembretes_fila SET status = 'enviado', enviado_em = datetime('now') WHERE id = ? AND tenant_id = ?",
    [filaId, tenant],
  );
  return true;
}
