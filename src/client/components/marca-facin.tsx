/** Linha discreta do plano grátis. No pago, não renderiza. */
export function MarcaFacin({ mostrar, texto }: { mostrar: boolean; texto?: string }) {
  if (!mostrar) return null;
  return <p class="marca-linha">{texto || "Pedido feito com o facin"}</p>;
}
