/** Cliente HTTP mínimo do facin-pdv (fetch + JSON). */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

export function getToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setToken(token: string | null, tenant?: string): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
    if (tenant) localStorage.setItem(TENANT_KEY, tenant);
  } catch { /* sem storage */ }
}

export function getTenant(): string | null {
  try {
    return localStorage.getItem(TENANT_KEY);
  } catch {
    return null;
  }
}

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const tenant = getTenant();
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  if (tenant) headers["x-facin-tenant"] = tenant;
  const res = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Erro ${res.status}`);
  }
  return data as T;
}

export interface Produto {
  id: number;
  name: string;
  description: string;
  category: string;
  price: number;
  cost: number;
  stock: number;
  estoque_minimo: number;
  ativo: number;
}

export interface Cliente {
  id: number;
  name: string;
  phone: string;
  nao_receber_whatsapp?: number;
}

export interface Venda {
  id: number;
  identifier: string;
  cliente_id: number;
  total: number;
  desconto: number;
  forma_pagamento: string;
  status: string;
  created_at: string;
  cliente_name?: string;
  cliente_phone?: string;
}

export interface Pedido {
  id: number;
  identifier: string;
  cliente_nome: string;
  cliente_telefone: string;
  tipo: string;
  endereco: string;
  total: number;
  status: string;
  forma_pagamento: string;
  created_at: string;
}

export interface FilaItem {
  id: number;
  pedido_id: number;
  identifier: string;
  cliente_name: string;
  cliente_phone: string;
  tipo: string;
  mensagem: string;
  status: string;
  whatsapp_link: string;
}
