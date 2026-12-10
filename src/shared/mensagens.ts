/**
 * Mensagens por WhatsApp — disparo manual via wa.me, sem API paga.
 */
import { digitsOnly } from "./format.ts";

export function primeiroNome(nome: string): string {
  return (nome ?? "").trim().split(/\s+/)[0] ?? "";
}

export function renderMensagem(template: string, nome: string): string {
  return (template ?? "").replace(/\{nome\}/g, primeiroNome(nome));
}

export function normalizePhoneWaMe(phone: string): string {
  const d = digitsOnly(phone);
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d.startsWith("55") ? d : "";
  return "";
}

export function waMeLink(phone: string, message: string): string {
  const digits = normalizePhoneWaMe(phone);
  if (!digits) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function formatDataBR(dateISO: string): string {
  const [y, m, d] = (dateISO ?? "").split("-");
  return d && m && y ? `${d}/${m}/${y}` : dateISO;
}

/** Confirmação de pedido (dono -> cliente), 1 toque no painel. */
export function confirmacaoPedidoMessage(opts: {
  shopName: string;
  clientName: string;
  identifier: string;
  total: number;
  tipo: string;
}): string {
  const tipo = opts.tipo === "entrega" ? "entrega" : "retirada";
  const total = (opts.total ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName}. ` +
    `Seu pedido ${opts.identifier} (${tipo}) no valor de ${total} está confirmado. ` +
    `Qualquer coisa, responde aqui.`
  );
}

/** Mensagem de retorno para quem não compra há um tempo. */
export function retornoMessage(opts: {
  shopName: string;
  clientName: string;
  diasSemVisita: number;
}): string {
  const dias = opts.diasSemVisita >= 30
    ? `faz ${Math.round(opts.diasSemVisita / 30)} ${Math.round(opts.diasSemVisita / 30) === 1 ? "mês" : "meses"}`
    : `faz ${opts.diasSemVisita} dias`;
  return (
    `Oi, ${primeiroNome(opts.clientName)}! Aqui é da ${opts.shopName}. ${dias.charAt(0).toUpperCase()}${dias.slice(1)} que você não passa. ` +
    `Quando quiser, o cardápio está no mesmo link de sempre.`
  );
}
