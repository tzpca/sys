import type { ReactNode } from "react";
import { StatusBadge } from "./StatusBadge";

export function DossierHeader({
  title,
  status,
  kpis,
  actions,
}: {
  title: string;
  status: string;
  kpis: Array<{ label: string; value: string }>;
  actions?: ReactNode;
}) {
  return (
    <header className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>{title}</h1>
          <StatusBadge status={status} />
        </div>
        {actions}
      </div>
      <div className="kpis">
        {kpis.map((kpi) => (
          <div className="kpi" key={kpi.label}>
            <div className="muted">{kpi.label}</div>
            <strong>{kpi.value}</strong>
          </div>
        ))}
      </div>
    </header>
  );
}
