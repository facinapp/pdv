export function EmptyState({
  title,
  hint,
  action,
  onAction,
}: {
  title: string;
  hint: string;
  action?: string;
  onAction?: () => void;
}) {
  return (
    <div class="card empty">
      <p class="empty-title">{title}</p>
      <p class="meta">{hint}</p>
      {action && onAction ? (
        <button type="button" class="btn-primary gap-top" onClick={onAction}>{action}</button>
      ) : null}
    </div>
  );
}
