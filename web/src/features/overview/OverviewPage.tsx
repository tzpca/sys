import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";

interface Overview {
  totalAssets: number;
  totalSpaces: number;
  occupiedSpaces: number;
  vacantSpaces: number;
  occupancyPercent: number;
  activeAgreements: number;
  upcoming: Array<{ agreementId: string; code: string; endDate: string; kind: string }>;
}

export function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  useEffect(() => {
    api.get<Overview>("/api/v1/overview").then(setData);
  }, []);
  if (!data) {
    return <p>Loading overview…</p>;
  }
  return (
    <section className="stack">
      <h1>Overview</h1>
      <div className="kpis">
        <div className="kpi"><div className="muted">Total assets</div><strong>{data.totalAssets}</strong></div>
        <div className="kpi"><div className="muted">Total spaces</div><strong>{data.totalSpaces}</strong></div>
        <div className="kpi"><div className="muted">Occupied spaces</div><strong>{data.occupiedSpaces}</strong></div>
        <div className="kpi"><div className="muted">Vacant spaces</div><strong>{data.vacantSpaces}</strong></div>
        <div className="kpi"><div className="muted">Occupancy</div><strong>{data.occupancyPercent}%</strong></div>
        <div className="kpi"><div className="muted">Active agreements</div><strong>{data.activeAgreements}</strong></div>
      </div>
      <h2>Upcoming expirations, renewals, and escalations</h2>
      <ul>
        {data.upcoming.map((item) => (
          <li key={item.agreementId}>
            <Link to={`/agreements/${item.agreementId}`}>{item.code}</Link> · {item.kind} · {item.endDate}
          </li>
        ))}
      </ul>
    </section>
  );
}
