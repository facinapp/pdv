import { formatISODateBR } from "../shared/format";

export const FORMA: Record<string, string> = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
};

export function formaLabel(forma: string): string {
  return FORMA[forma] ?? forma;
}

export function statusPedido(status: string): string {
  const map: Record<string, string> = {
    aberto: "Aguardando confirmação",
    preparo: "Em preparo",
    pronto: "Pronto",
    entregue: "Entregue",
    cancelado: "Cancelado",
  };
  return map[status] ?? status;
}

export function pillPedido(status: string): string {
  if (status === "cancelado") return "pill pill-off";
  if (status === "pronto" || status === "entregue") return "pill pill-ok";
  return "pill pill-espera";
}

export function statusVenda(status: string): string {
  if (status === "cancelada") return "Cancelada";
  if (status === "fechada") return "Fechada";
  return status;
}

export function quando(iso: string): string {
  const dia = formatISODateBR((iso ?? "").slice(0, 10));
  const hora = (iso ?? "").slice(11, 16);
  if (!dia) return "";
  return hora ? `${dia} ${hora}` : dia;
}
