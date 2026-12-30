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
  financials?: { totalsByCurrency: Record<string, Record<string, number>> };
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
      {data.financials ? Object.entries(data.financials.totalsByCurrency).map(([currency, totals]) => (
        <div className="kpis" key={currency}>
          <div className="kpi"><div className="muted">Charged this month ({currency})</div><strong>{totals.chargedThisMonthCents}</strong></div>
          <div className="kpi"><div className="muted">Collected this month ({currency})</div><strong>{totals.collectedThisMonthCents}</strong></div>
          <div className="kpi"><div className="muted">Outstanding receivables ({currency})</div><strong>{totals.outstandingReceivablesCents}</strong></div>
          <div className="kpi"><div className="muted">Overdue receivables ({currency})</div><strong>{totals.overdueReceivablesCents}</strong></div>
          <div className="kpi"><div className="muted">Deposits held ({currency})</div><strong>{totals.depositsHeldCents}</strong></div>
          <div className="kpi"><div className="muted">NOI year-to-date ({currency})</div><strong>{totals.noiYearToDateCents}</strong></div>
        </div>
      )) : null}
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
