import { formatTimestamp } from "../format";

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
      {items.map((item) => {
        const stamp = formatTimestamp(item.occurredAt);
        return (
          <li key={item.id}>
            <strong>{item.summary}</strong>
            <div className="muted">
              <time dateTime={item.occurredAt} title={stamp} tabIndex={0}>{stamp}</time>
              {item.source ? ` · ${item.source}` : ""}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
