import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { canAckAlerts, canMutateOps } from "../vault/labels";
import { ActionsMenu } from "../../components/ActionsMenu";
import { formatDate, formatFrequency, formatMoney, labelFor, localToday } from "../../format";
import { OperationsCreateDrawer } from "./OperationsCreateDrawer";

type CreateKind = "work-order" | "schedule" | "inspection" | "coi";

export function OperationsPage({ user }: { user: AuthUser }) {
  const [params, setParams] = useSearchParams();
  const section = params.get("section") ?? "work-orders";
  const [workOrders, setWorkOrders] = useState<Page<any> | null>(null);
  const [schedules, setSchedules] = useState<Page<any> | null>(null);
  const [inspections, setInspections] = useState<Page<any> | null>(null);
  const [cois, setCois] = useState<Page<any> | null>(null);
  const [dates, setDates] = useState<Page<any> | null>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [preview, setPreview] = useState<any>(null);
  const initialKind: CreateKind | null = params.get("new") === "work-order" ? "work-order" : params.get("new") === "inspection" ? "inspection" : params.get("new") === "coi" ? "coi" : params.get("new") === "schedule" ? "schedule" : null;
  const [createKind, setCreateKind] = useState<CreateKind | null>(initialKind);
  const [assets, setAssets] = useState<any[]>([]);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [parties, setParties] = useState<any[]>([]);

  function setSection(next: string) {
    const copy = new URLSearchParams(params);
    copy.set("section", next);
    setParams(copy);
  }

  function openCreate(kind: CreateKind, nextSection: string) {
    setCreateKind(kind);
    setSection(nextSection);
  }

  async function reload() {
    setWorkOrders(await api.get("/api/v1/operations/work-orders?limit=50"));
    setSchedules(await api.get("/api/v1/operations/maintenance-schedules?limit=50"));
    setInspections(await api.get("/api/v1/operations/inspections?limit=50"));
    setCois(await api.get("/api/v1/operations/coi?limit=50"));
    setDates(await api.get("/api/v1/operations/critical-dates?limit=50"));
    const alertPage = await api.get<{ items: any[] }>("/api/v1/operations/alerts");
    setAlerts(alertPage.items);
  }

  useEffect(() => { reload().catch(() => undefined); }, [section]);
  useEffect(() => {
    api.get<Page<any>>("/api/v1/assets?limit=200").then((page) => setAssets(page.items)).catch(() => undefined);
    api.get<Page<any>>("/api/v1/agreements?limit=200").then((page) => setAgreements(page.items)).catch(() => undefined);
    api.get<Page<any>>("/api/v1/parties?limit=200").then((page) => setParties(page.items)).catch(() => undefined);
  }, []);

  const openCount = workOrders?.items.filter((item) => item.status === "open" || item.status === "in_progress").length ?? 0;
  const today = localToday();
  const soonDate = new Date();
  soonDate.setDate(soonDate.getDate() + 30);
  const soon = localToday(soonDate);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const visibleAlerts = showAllAlerts ? alerts : alerts.slice(0, 5);
  const primaryCreate = section === "maintenance" ? "schedule" : section === "inspections" ? "inspection" : section === "insurance" ? "coi" : "work-order";
  const primaryLabel = primaryCreate === "schedule" ? "New schedule" : primaryCreate === "inspection" ? "New inspection" : primaryCreate === "coi" ? "New insurance certificate" : "New work order";

  return (
    <section className="stack">
      <h1>Operations</h1>
      <div className="tabs">
        {[
          ["work-orders", "Work Orders"],
          ["maintenance", "Preventive Maintenance"],
          ["inspections", "Inspections"],
          ["insurance", "Insurance & Critical Dates"],
        ].map(([id, label]) => (
          <button key={id} type="button" className={section === id ? "active" : ""} onClick={() => setSection(id)}>{label}</button>
        ))}
      </div>
      <p><Link to="/operations?section=work-orders">{openCount === 1 ? "1 open work order" : `${openCount} open work orders`}</Link></p>
      {alerts.length ? (
        <div className="stack">
          <ul>
            {visibleAlerts.map((alert) => (
              <li key={alert.id}>
                {alert.label}{" "}
                {canAckAlerts(user.role) ? <button type="button" onClick={() => api.post(`/api/v1/operations/alerts/${alert.id}/acknowledge`).then(reload)}>Acknowledge</button> : null}
              </li>
            ))}
          </ul>
          {alerts.length > 5 && !showAllAlerts ? <button type="button" onClick={() => setShowAllAlerts(true)}>Show all ({alerts.length})</button> : null}
        </div>
      ) : <p>No unacknowledged alerts.</p>}
      {canMutateOps(user.role) ? (
        <div className="row">
          <button type="button" onClick={() => openCreate(primaryCreate, section)}>{primaryLabel}</button>
          <ActionsMenu label="More actions">
            {primaryCreate !== "work-order" ? <button type="button" onClick={() => openCreate("work-order", "work-orders")}>New work order</button> : null}
            {primaryCreate !== "schedule" ? <button type="button" onClick={() => openCreate("schedule", "maintenance")}>New schedule</button> : null}
            {primaryCreate !== "inspection" ? <button type="button" onClick={() => openCreate("inspection", "inspections")}>New inspection</button> : null}
            {primaryCreate !== "coi" ? <button type="button" onClick={() => openCreate("coi", "insurance")}>New insurance certificate</button> : null}
          </ActionsMenu>
        </div>
      ) : null}

      {section === "work-orders" ? (
        workOrders ? (
          <DataTable
            columns={[{ key: "number", label: "Number" }, { key: "title", label: "Title" }, { key: "location", label: "Location" }, { key: "due", label: "Due date" }, { key: "status", label: "Status" }, { key: "cost", label: "Cost" }]}
            rows={workOrders.items.map((item) => ({
              number: <Link to={`/operations/work-orders/${item.id}`}>{item.number}</Link>,
              title: item.title,
              location: item.spaceCode ? `${item.spaceCode} ${item.spaceName ?? ""}` : item.assetName ?? "—",
              due: formatDate(item.dueDate),
              status: labelFor(item.status),
              cost: `Estimate ${formatMoney(item.estimatedCostCents, item.currency)} · Actual ${formatMoney(item.actualCostCents, item.currency)}`,
            }))}
          />
        ) : <p>Loading work orders…</p>
      ) : null}

      {section === "maintenance" ? (
        <div className="stack">
          {canMutateOps(user.role) ? (
            <button type="button" onClick={async () => setPreview(await api.post("/api/v1/operations/maintenance-schedules/generate/preview"))}>Review due maintenance</button>
          ) : null}
          {preview ? (
            <div className="stack">
              <p>{preview.total} work orders would be created.</p>
              <ul>{preview.items?.map((item: any) => <li key={`${item.scheduleId}-${item.occurrenceDate}`}>{item.title} · {formatDate(item.occurrenceDate)}</li>)}</ul>
              {canMutateOps(user.role) ? <button type="button" className="primary" onClick={async () => { await api.postFinancial("/api/v1/operations/maintenance-schedules/generate"); setPreview(null); await reload(); }}>Create work orders</button> : null}
            </div>
          ) : null}
          {schedules ? (
            <DataTable
              columns={[{ key: "title", label: "Title" }, { key: "next", label: "Next due" }, { key: "state", label: "State" }]}
              rows={schedules.items.map((item) => ({
                title: <Link to={`/operations/maintenance/${item.id}`}>{item.title}</Link>,
                next: formatDate(item.nextDueDate),
                state: `${labelFor(item.state)} · ${formatFrequency(item.frequency, Number(item.interval ?? 1))}`,
              }))}
            />
          ) : <p>Loading schedules…</p>}
        </div>
      ) : null}

      {section === "inspections" ? (
        inspections ? (
          <DataTable
            columns={[{ key: "type", label: "Type" }, { key: "status", label: "Status" }, { key: "date", label: "Scheduled" }]}
            rows={inspections.items.map((item) => ({
              type: <Link to={`/operations/inspections/${item.id}`}>{item.type === "move_in" ? "Move-in inspection" : item.type === "move_out" ? "Move-out inspection" : labelFor(item.type)}</Link>,
              status: labelFor(item.status),
              date: formatDate(item.scheduledDate),
            }))}
          />
        ) : <p>Loading inspections…</p>
      ) : null}

      {section === "insurance" ? (
        <div className="stack">
          <h2>Expired or overdue</h2>
          <DateGroup items={(dates?.items ?? []).filter((item) => item.dueDate < today)} />
          <h2>Due in the next 30 days</h2>
          <DateGroup items={(dates?.items ?? []).filter((item) => item.dueDate >= today && item.dueDate <= soon)} />
          <h2>Later</h2>
          <DateGroup items={(dates?.items ?? []).filter((item) => item.dueDate > soon)} />
          <h2>Certificates of insurance</h2>
          <ul>{cois?.items.map((item) => <li key={item.id}><Link to={`/operations/coi/${item.id}`}>{item.policyNumber}</Link> · {labelFor(item.status)} · expires {formatDate(item.expiryDate)}</li>)}</ul>
        </div>
      ) : null}

      <OperationsCreateDrawer
        user={user}
        kind={createKind ?? "work-order"}
        open={createKind !== null}
        assets={assets}
        agreements={agreements}
        parties={parties}
        onClose={() => setCreateKind(null)}
        onSaved={reload}
      />
    </section>
  );
}

function DateGroup({ items }: { items: any[] }) {
  if (!items.length) return <p>None</p>;
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>
          {item.reason ?? item.title} · {item.source === "custom" || item.type === "custom" ? "Custom date" : labelFor(item.type)} · {formatDate(item.dueDate)} · {item.title} · {labelFor(item.status)}
        </li>
      ))}
    </ul>
  );
}
