/** Cliente HTTP do painel. Mensagens de falha saem em português. */

const TOKEN_KEY = "facin_token";
const TENANT_KEY = "facin_tenant";

const FALHAS: Record<string, string> = {
  "Failed to fetch": "Sem conexão. Tente de novo.",
  "NetworkError when attempting to fetch resource.": "Sem conexão. Tente de novo.",
  "Load failed": "Sem conexão. Tente de novo.",
  "Network request failed": "Sem conexão. Tente de novo.",
  "The user aborted a request.": "A busca foi interrompida. Tente de novo.",
  Unauthorized: "Entre de novo para continuar.",
  Forbidden: "Você não pode ver isto.",
  "Not Found": "Não encontramos isto.",
  "Internal Server Error": "Algo deu errado. Tente de novo.",
};

export function mensagemErro(e: unknown, fallback = "Algo deu errado. Tente de novo."): string {
  const raw = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  const limpo = raw.trim();
  if (!limpo) return fallback;
  if (FALHAS[limpo]) return FALHAS[limpo];
  if (/^failed to fetch/i.test(limpo) || /^networkerror/i.test(limpo)) return FALHAS["Failed to fetch"];
  return limpo;
}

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
    if (token === null) localStorage.removeItem(TENANT_KEY);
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
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new Error(mensagemErro(e));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const rotaDeEntrada = path.startsWith("/api/auth/login")
      || path.startsWith("/api/auth/cadastro")
      || path === "/api/owner/login"
      || path === "/api/owner/setup";
    if (res.status === 401 && token && !rotaDeEntrada) {
      setToken(null);
      window.dispatchEvent(new Event("facin-auth"));
    }
    const msg = (data as { error?: string }).error;
    throw new Error(msg ? mensagemErro(msg) : "Não foi possível concluir. Tente de novo.");
  }
  return data as T;
}

/** Leitura pública, sem token do dono. O tenant vai na query. */
export async function publicGet<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path);
  } catch (e) {
    throw new Error(mensagemErro(e));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data as { error?: string }).error;
    throw new Error(msg ? mensagemErro(msg) : "Não foi possível carregar. Tente de novo.");
  }
  return data as T;
}

export interface LojaPublica {
  tenant: string;
  nome: string;
  whatsapp: string;
  endereco: string;
  mostrarMarca?: boolean;
  marca?: string;
  fiscal?: string;
}

export interface PlanoPainel {
  plano: "gratis" | "pago";
  mes: string;
  uso: number;
  teto: number;
  ilimitado: boolean;
  emCarencia: boolean;
  bloqueado: boolean;
  carenciaAte: string;
  carenciaTexto: string;
  aviso: string;
  mostrarMarca: boolean;
  marca: string;
  usuariosInclusos: number;
  usuariosExtras: number;
  pontosExtras: number;
  ciclo: string;
  proposta: {
    aviso: string;
    mensal: string;
    anualPorMes: string;
    usuarioExtra: string;
    pontoExtra: string;
  };
  fiscal: string;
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
  observacoes?: string;
}

export interface VendaItem {
  id: number;
  produto_name: string;
  quantidade: number;
  preco_unitario: number;
}

export interface VendaDetalhe extends Venda {
  itens: VendaItem[];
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
  observacoes?: string;
  created_at: string;
}

export interface PedidoItem {
  id: number;
  nome: string;
  quantidade: number;
  preco_unitario: number;
}

export interface PedidoDetalhe extends Pedido {
  itens: PedidoItem[];
}

export interface ClienteDetalhe extends Cliente {
  vendas: Venda[];
  pedidos: Pedido[];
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

export interface CaixaMovimento {
  id: number;
  tipo: string;
  valor: number;
  forma_pagamento: string;
  descricao: string;
  created_at: string;
}

export interface CaixaDia {
  total: number;
  entradas: number;
  saidas: number;
  por_forma: Record<string, number>;
  movimentos: CaixaMovimento[];
}

export interface Resumo {
  shopName: string;
  vendas: number;
  receita_vendas: number;
  pedidos_abertos: number;
  pedidos_hoje: number;
  estoque_baixo: number;
  caixa_total: number;
  por_forma: Record<string, number>;
}

export interface Ajustes {
  nome: string;
  whatsapp: string;
  endereco: string;
  retorno_dias: number;
  estoque_minimo_padrao: number;
  pix_chave: string;
  pix_nome: string;
  pix_cidade: string;
}

export interface Mensagem {
  id: number;
  titulo: string;
  mensagem: string;
  status: string;
  envios?: number;
  enviados?: number;
  created_at: string;
}

export interface MensagemEnvio {
  id: number;
  cliente_name: string;
  cliente_phone: string;
  status: string;
  mensagem: string;
  whatsapp_link: string;
}

export interface RetornoItem {
  cliente_name: string;
  cliente_phone: string;
  dias_sem_visita: number;
  mensagem: string;
  whatsapp_link: string;
}
