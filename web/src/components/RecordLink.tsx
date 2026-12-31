import { Link } from "react-router-dom";

export function RecordLink({
  to,
  label,
  unavailable,
}: {
  to?: string | null;
  label?: string | null;
  unavailable?: boolean;
}) {
  if (unavailable || !label) {
    return <span>Unavailable record</span>;
  }
  if (!to) {
    return <span>{label}</span>;
  }
  return <Link to={to}>{label}</Link>;
}
