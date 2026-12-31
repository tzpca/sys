import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/Drawer";
import { canAckAlerts, canMutateOps } from "../vault/labels";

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
  const [createOpen, setCreateOpen] = useState(params.get("new") === "work-order" || params.get("new") === "inspection" || params.get("new") === "coi");
  const [assets, setAssets] = useState<any[]>([]);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [parties, setParties] = useState<any[]>([]);
  const [form, setForm] = useState<Record<string, string>>({});

  function setSection(next: string) {
    const copy = new URLSearchParams(params);
    copy.set("section", next);
    setParams(copy);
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
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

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
        <ul>
          {alerts.map((alert) => (
            <li key={alert.id}>
              {alert.label}{" "}
              {canAckAlerts(user.role) ? <button type="button" onClick={() => api.post(`/api/v1/operations/alerts/${alert.id}/acknowledge`).then(reload)}>Acknowledge</button> : null}
            </li>
          ))}
        </ul>
      ) : <p>No unacknowledged alerts.</p>}
      {canMutateOps(user.role) ? (
        <div className="row">
          <button type="button" onClick={() => { setForm({}); setCreateOpen(true); setSection("work-orders"); }}>Create work order</button>
          <button type="button" onClick={() => { setForm({}); setCreateOpen(true); setSection("inspections"); }}>Schedule inspection</button>
          <button type="button" onClick={() => { setForm({}); setCreateOpen(true); setSection("insurance"); }}>Add insurance certificate</button>
        </div>
      ) : null}

      {section === "work-orders" ? (
        workOrders ? (
          <DataTable
            columns={[{ key: "number", label: "Number" }, { key: "title", label: "Title" }, { key: "status", label: "Status" }, { key: "cost", label: "Cost" }]}
            rows={workOrders.items.map((item) => ({
              number: <Link to={`/operations/work-orders/${item.id}`}>{item.number}</Link>,
              title: item.title,
              status: item.status,
              cost: `Estimate ${item.estimatedCostCents ?? "—"} · Actual ${item.actualCostCents}`,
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
              <ul>{preview.items?.map((item: any) => <li key={`${item.scheduleId}-${item.occurrenceDate}`}>{item.title} · {item.occurrenceDate}</li>)}</ul>
              {canMutateOps(user.role) ? <button type="button" className="primary" onClick={async () => { await api.postFinancial("/api/v1/operations/maintenance-schedules/generate"); setPreview(null); await reload(); }}>Create work orders</button> : null}
            </div>
          ) : null}
          {schedules ? (
            <DataTable
              columns={[{ key: "title", label: "Title" }, { key: "next", label: "Next due" }, { key: "state", label: "State" }]}
              rows={schedules.items.map((item) => ({
                title: <Link to={`/operations/maintenance/${item.id}`}>{item.title}</Link>,
                next: item.nextDueDate,
                state: item.state,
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
              type: <Link to={`/operations/inspections/${item.id}`}>{item.type}</Link>,
              status: item.status,
              date: item.scheduledDate ?? "—",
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
          <ul>{cois?.items.map((item) => <li key={item.id}><Link to={`/operations/coi/${item.id}`}>{item.policyNumber}</Link> · {item.status} · expires {item.expiryDate}</li>)}</ul>
        </div>
      ) : null}

      <Drawer title={section === "inspections" ? "Schedule inspection" : section === "insurance" ? "Add insurance certificate" : "Create work order"} open={createOpen} onClose={() => setCreateOpen(false)}>
        <div className="stack">
          {section === "work-orders" || params.get("new") === "work-order" ? (
            <>
              <label>Asset<select value={form.assetId ?? ""} onChange={(event) => setForm({ ...form, assetId: event.target.value, holdingEntityId: assets.find((asset) => asset.id === event.target.value)?.holdingEntityId ?? "" })}>
                <option value="">Select asset</option>
                {assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
              </select></label>
              <label>Title<input value={form.title ?? ""} onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
              <button type="button" className="primary" onClick={async () => {
                await api.post("/api/v1/operations/work-orders", { holdingEntityId: form.holdingEntityId, assetId: form.assetId, title: form.title, priority: "normal" });
                setCreateOpen(false);
                await reload();
              }}>Save</button>
            </>
          ) : null}
          {section === "inspections" ? (
            <>
              <label>Agreement<select value={form.agreementId ?? ""} onChange={(event) => setForm({ ...form, agreementId: event.target.value })}>
                <option value="">Select agreement</option>
                {agreements.map((item) => <option key={item.id} value={item.id}>{item.code}</option>)}
              </select></label>
              <label>Type<select value={form.type ?? "move_in"} onChange={(event) => setForm({ ...form, type: event.target.value })}>
                <option value="move_in">Move-in</option>
                <option value="move_out">Move-out</option>
                <option value="routine">Routine</option>
              </select></label>
              <button type="button" className="primary" onClick={async () => {
                const agreement = agreements.find((item) => item.id === form.agreementId);
                const spaceIds = agreement?.spaces?.map((space: any) => space.id) ?? [];
                await api.post("/api/v1/operations/inspections", { agreementId: form.agreementId, type: form.type ?? "move_in", spaceIds });
                setCreateOpen(false);
                await reload();
              }}>Save</button>
            </>
          ) : null}
          {section === "insurance" ? (
            <>
              <label>Insured party<select value={form.partyId ?? ""} onChange={(event) => setForm({ ...form, partyId: event.target.value })}>
                <option value="">Select party</option>
                {parties.map((item) => <option key={item.id} value={item.id}>{item.displayName}</option>)}
              </select></label>
              <label>Holding Entity ID<input value={form.holdingEntityId ?? assets[0]?.holdingEntityId ?? ""} onChange={(event) => setForm({ ...form, holdingEntityId: event.target.value })} /></label>
              <label>Insurer<input value={form.insurer ?? ""} onChange={(event) => setForm({ ...form, insurer: event.target.value })} /></label>
              <label>Policy number<input value={form.policyNumber ?? ""} onChange={(event) => setForm({ ...form, policyNumber: event.target.value })} /></label>
              <label>Effective date<input value={form.effectiveDate ?? ""} onChange={(event) => setForm({ ...form, effectiveDate: event.target.value })} /></label>
              <label>Expiry date<input value={form.expiryDate ?? ""} onChange={(event) => setForm({ ...form, expiryDate: event.target.value })} /></label>
              <button type="button" className="primary" onClick={async () => {
                await api.post("/api/v1/operations/coi", {
                  holdingEntityId: form.holdingEntityId || assets[0]?.holdingEntityId,
                  insuredPartyId: form.partyId,
                  insurer: form.insurer,
                  policyNumber: form.policyNumber,
                  effectiveDate: form.effectiveDate,
                  expiryDate: form.expiryDate,
                });
                setCreateOpen(false);
                await reload();
              }}>Save</button>
            </>
          ) : null}
        </div>
      </Drawer>
    </section>
  );
}

function DateGroup({ items }: { items: any[] }) {
  if (!items.length) return <p>None</p>;
  return (
    <ul>
      {items.map((item) => (
        <li key={item.id}>{item.reason} · {item.title} · {item.dueDate} · {item.source === "custom" ? "Custom date" : item.reason}</li>
      ))}
    </ul>
  );
}
