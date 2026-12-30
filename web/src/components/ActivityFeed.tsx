export function ActivityFeed({
  items,
}: {
  items: Array<{ id: string; summary: string; occurredAt: string; source?: string }>;
}) {
  if (items.length === 0) {
    return <p className="muted">No activity recorded yet.</p>;
  }
  return (
    <ol>
      {items.map((item) => (
        <li key={item.id}>
          <strong>{item.summary}</strong>
          <div className="muted">
            {item.occurredAt}
            {item.source ? ` · ${item.source}` : ""}
          </div>
        </li>
      ))}
    </ol>
  );
}
