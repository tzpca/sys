export function StatusBadge({ status }: { status: string }) {
  const icon = status === "active" || status === "occupied" ? "●" : status === "vacant" || status === "draft" ? "○" : "■";
  return (
    <span className="badge">
      <span aria-hidden="true">{icon}</span>
      <span>{status}</span>
    </span>
  );
}
