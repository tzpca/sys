import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { canMutateOps } from "../vault/labels";
import { formatDate, inspectionTitle, labelFor } from "../../format";

export function InspectionDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [comparison, setComparison] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  async function reload() {
    if (!id) return;
    const inspection = await api.get<any>(`/api/v1/operations/inspections/${id}`);
    setData(inspection);
    if (inspection.compareToInspectionId) {
      setComparison(await api.get(`/api/v1/operations/inspections/${id}/comparison`).catch(() => null));
    }
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=inspection&targetId=${id}`);
    setActivity(feed.items);
  }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=inspections" }, { label: inspectionTitle(data.type) }]} />
      <DossierHeader title={inspectionTitle(data.type)} status={data.status} kpis={[
        { label: "Scheduled", value: formatDate(data.scheduledDate) },
        { label: "Completed", value: formatDate(data.completedDate) },
        { label: "Spaces", value: String(data.spaceIds?.length ?? 0) },
      ]} actions={canMutateOps(user.role) && data.status !== "completed" ? (
        <ActionsMenu>
          {data.status === "scheduled" ? <button type="button" onClick={async () => { await api.patch(`/api/v1/operations/inspections/${id}`, { expectedVersion: data.version, status: "in_progress" }); await reload(); }}>Start</button> : null}
          <button type="button" onClick={async () => { await api.post(`/api/v1/operations/inspections/${id}/complete`, { expectedVersion: data.version }); await reload(); }}>Complete</button>
        </ActionsMenu>
      ) : null} />
      <p>Agreement: {data.agreementId ? <Link to={`/agreements/${data.agreementId}`}>{data.agreementCode ?? "Unavailable record"}</Link> : "—"}</p>
      <ul>{data.items?.map((item: any) => <li key={item.id}>{item.area}: {labelFor(item.condition)} {item.notes ?? ""}</li>)}</ul>
      {comparison ? (
        <div>
          <h2>Comparison with move-in</h2>
          <ul>{comparison.differences?.map((item: any) => <li key={item.area}>{item.area}: {item.change} ({item.from ?? "—"} → {item.to ?? "—"})</li>)}</ul>
        </div>
      ) : null}
      {data.status === "completed" && data.type === "move_out" ? <p><Link to={`/agreements/${data.agreementId}`}>Open move-out and deposit settlement</Link></p> : null}
      <h2>Activity</h2>
      <ActivityFeed items={activity} />
    </section>
  );
}
