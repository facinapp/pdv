export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div class="card error-box" role="alert">
      <p class="error-title">Não deu para carregar</p>
      <p class="meta" style={{ color: "var(--color-error-text)" }}>{message}</p>
      <button type="button" class="btn-secondary gap-top" onClick={onRetry}>Tentar de novo</button>
    </div>
  );
}
