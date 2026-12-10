export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div aria-busy="true" aria-live="polite" aria-label="Carregando">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} class="card skeleton-card">
          <div class="skeleton-line" style={{ width: i % 2 === 0 ? "42%" : "58%" }} />
          <div class="skeleton-line" style={{ width: "76%", marginTop: 12 }} />
        </div>
      ))}
    </div>
  );
}
