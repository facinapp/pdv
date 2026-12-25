/**
 * Lista "Hora de voltar" — cliente sem compra há tempo.
 */
import { get, query } from "../db.ts";

export interface RetornoRow {
  cliente_id: number;
  cliente_name: string;
  cliente_phone: string;
  ultima_compra: string;
  dias_sem_visita: number;
}

export async function listarRetorno(tenant: string, retornoDias: number, hojeISO: string): Promise<RetornoRow[]> {
  const fromVendas = await query<{
    cliente_id: number; cliente_name: string; cliente_phone: string; ultima_compra: string;
  }>(
    `SELECT v.cliente_id, c.name as cliente_name, c.phone as cliente_phone,
            MAX(substr(v.created_at, 1, 10)) as ultima_compra
     FROM vendas v
     JOIN clientes c ON c.id = v.cliente_id AND c.tenant_id = v.tenant_id
     WHERE v.tenant_id = ? AND v.status = 'fechada' AND v.cliente_id > 0
       AND COALESCE(c.nao_receber_whatsapp, 0) = 0
     GROUP BY v.cliente_id`,
    [tenant],
  );
  const fromPedidos = await query<{
    cliente_id: number; cliente_name: string; cliente_phone: string; ultima_compra: string;
  }>(
    `SELECT p.cliente_id, c.name as cliente_name, c.phone as cliente_phone,
            MAX(substr(p.created_at, 1, 10)) as ultima_compra
     FROM pedidos p
     JOIN clientes c ON c.id = p.cliente_id AND c.tenant_id = p.tenant_id
     WHERE p.tenant_id = ? AND p.status = 'entregue' AND p.cliente_id > 0
       AND COALESCE(c.nao_receber_whatsapp, 0) = 0
     GROUP BY p.cliente_id`,
    [tenant],
  );

  const map = new Map<number, RetornoRow & { ultima_compra: string }>();
  for (const r of [...fromVendas, ...fromPedidos]) {
    const prev = map.get(r.cliente_id);
    if (!prev || r.ultima_compra > prev.ultima_compra) {
      map.set(r.cliente_id, {
        cliente_id: r.cliente_id,
        cliente_name: r.cliente_name,
        cliente_phone: r.cliente_phone,
        ultima_compra: r.ultima_compra,
        dias_sem_visita: 0,
      });
    }
  }

  const hoje = new Date(`${hojeISO}T12:00:00`);
  const out: RetornoRow[] = [];
  for (const r of map.values()) {
    const ultima = new Date(`${r.ultima_compra}T12:00:00`);
    const dias = Math.floor((hoje.getTime() - ultima.getTime()) / (1000 * 60 * 60 * 24));
    if (dias < retornoDias) continue;
    const aberto = await get<{ count: number }>(
      `SELECT COUNT(*) as count FROM pedidos
       WHERE tenant_id = ? AND cliente_id = ? AND status IN ('aberto', 'preparo', 'pronto')`,
      [tenant, r.cliente_id],
    );
    if ((aberto?.count ?? 0) > 0) continue;
    out.push({ ...r, dias_sem_visita: dias });
  }
  return out.sort((a, b) => b.dias_sem_visita - a.dias_sem_visita);
}
