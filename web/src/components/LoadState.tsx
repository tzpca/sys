import { useState, type ReactNode } from "react";

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return <p>{label}</p>;
}

export function EmptyState({ children }: { children: string }) {
  return <p className="muted">{children}</p>;
}

export function ErrorState({ section, onRetry }: { section: string; onRetry: () => void }) {
  return (
    <p role="alert">
      Could not load {section}.{" "}
      <button type="button" onClick={onRetry}>Retry</button>
    </p>
  );
}

export function ViewAllList<T>({
  items,
  render,
  empty,
}: {
  items: T[];
  render: (item: T) => ReactNode;
  empty: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (items.length === 0) {
    return <EmptyState>{empty}</EmptyState>;
  }
  const visible = expanded ? items : items.slice(0, 10);
  return (
    <div className="stack">
      <ul>{visible.map(render)}</ul>
      {items.length > 10 && !expanded ? (
        <button type="button" onClick={() => setExpanded(true)}>View all ({items.length})</button>
      ) : null}
    </div>
  );
}
