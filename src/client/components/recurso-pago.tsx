export function RecursoPago({
  titulo,
  texto,
  onPlano,
}: {
  titulo: string;
  texto: string;
  onPlano: () => void;
}) {
  return (
    <div class="card recurso-pago">
      <p class="kicker">Plano pago</p>
      <p class="empty-title">{titulo}</p>
      <p class="meta">{texto}</p>
      <button type="button" class="btn-secondary gap-top" onClick={onPlano}>Ver o plano</button>
    </div>
  );
}
