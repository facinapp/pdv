import type { ComponentChildren } from "preact";

export function Card({ children }: { children: ComponentChildren }) {
  return <div class="card">{children}</div>;
}

export function CardButton({ children, onClick }: { children: ComponentChildren; onClick: () => void }) {
  return (
    <button type="button" class="card card-btn" onClick={onClick}>
      {children}
    </button>
  );
}
