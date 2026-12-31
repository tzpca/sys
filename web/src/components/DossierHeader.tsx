import type { ReactNode } from "react";
import { StatusBadge } from "./StatusBadge";

export function DossierHeader({
  title,
  status,
  kpis,
  actions,
  mapAction,
  occupancy,
}: {
  title: string;
  status?: string;
  kpis: Array<{ label: string; value: string }>;
  actions?: ReactNode;
  mapAction?: ReactNode;
  occupancy?: boolean;
}) {
  return (
    <header className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>{title}</h1>
          {status ? <StatusBadge status={status} occupancy={occupancy} /> : null}
        </div>
        <div className="row">
          {mapAction}
          {actions}
        </div>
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
