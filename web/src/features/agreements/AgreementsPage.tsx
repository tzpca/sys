import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { StatusBadge } from "../../components/StatusBadge";
import { canMutate, formatDate, formatMoney, labelFor } from "../../format";
import { RentRollPanel } from "../rent-roll/RentRollPanel";
import { AgreementStepper } from "./AgreementStepper";

interface Agreement {
  id: string;
  code: string;
  status: string;
  startDate: string;
  endDate: string | null;
  currentVersion: { baseRentCents: number; currency: string; escalationType: string } | null;
}

export function AgreementsPage({ user }: { user: AuthUser }) {
  const [tab, setTab] = useState<"list" | "rent" | "upcoming">("list");
  const [agreements, setAgreements] = useState<Agreement[]>([]);
  const [open, setOpen] = useState(false);
  const mutate = canMutate(user.role);
  const [params] = useSearchParams();
  useEffect(() => {
    if (params.get("new") === "1" && mutate) {
      setOpen(true);
    }
  }, [params, mutate]);

  async function reload() {
    const page = await api.get<Page<Agreement>>("/api/v1/agreements?limit=200");
    setAgreements(page.items);
  }

  useEffect(() => {
    reload().catch(() => undefined);
  }, []);

  const upcoming = agreements.filter((item) => item.status === "active" && item.endDate);

  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Agreements</h1>
        {mutate ? <button type="button" onClick={() => setOpen(true)}>New Agreement</button> : null}
      </div>
      <div className="tabs">
        <button type="button" className={tab === "list" ? "active" : ""} onClick={() => setTab("list")}>Active & All Agreements</button>
        <button type="button" className={tab === "rent" ? "active" : ""} onClick={() => setTab("rent")}>Live Rent Roll</button>
        <button type="button" className={tab === "upcoming" ? "active" : ""} onClick={() => setTab("upcoming")}>Upcoming Renewals & Escalations</button>
      </div>
      {tab === "list" ? (
        <DataTable
          columns={[
            { key: "code", label: "Agreement" },
            { key: "status", label: "Status" },
            { key: "term", label: "Term" },
            { key: "rent", label: "Current rent" },
          ]}
          rows={agreements.map((item) => ({
            code: <Link to={`/agreements/${item.id}`}>{item.code}</Link>,
            status: <StatusBadge status={item.status} />,
            term: `${formatDate(item.startDate)} → ${item.endDate ? formatDate(item.endDate) : "open"}`,
            rent: formatMoney(item.currentVersion?.baseRentCents, item.currentVersion?.currency),
          }))}
        />
      ) : null}
      {tab === "rent" ? <RentRollPanel /> : null}
      {tab === "upcoming" ? (
        <ul>
          {upcoming.map((item) => (
            <li key={item.id}>
              <Link to={`/agreements/${item.id}`}>{item.code}</Link> ends {formatDate(item.endDate)}
              {item.currentVersion?.escalationType && item.currentVersion.escalationType !== "none"
                ? ` · escalation ${labelFor(item.currentVersion.escalationType)}`
                : ""}
            </li>
          ))}
        </ul>
      ) : null}
      <AgreementStepper open={open} onClose={() => { setOpen(false); reload(); }} />
    </section>
  );
}
