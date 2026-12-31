import { labelFor, occupancyIcon } from "../format";

export function StatusBadge({ status, occupancy }: { status: string; occupancy?: boolean }) {
  const icon = occupancy
    ? occupancyIcon(status)
    : status === "active" || status === "occupied" || status === "paid" || status === "completed"
      ? "●"
      : status === "vacant" || status === "draft"
        ? "○"
        : "■";
  return (
    <span className={`badge badge-${status}`}>
      <span aria-hidden="true">{icon}</span>
      <span>{labelFor(status)}</span>
    </span>
  );
}
