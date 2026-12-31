import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { canMutateOps } from "../vault/labels";

export function WorkOrderDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  async function reload() {
    if (!id) return;
    setData(await api.get(`/api/v1/operations/work-orders/${id}`));
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=work_order&targetId=${id}`);
    setActivity(feed.items);
  }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  async function transition(status: string, reason?: string) {
    await api.post(`/api/v1/operations/work-orders/${id}/transition`, { expectedVersion: data.version, status, reason });
    await reload();
  }
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=work-orders" }, { label: data.number }]} />
      <DossierHeader title={`${data.number} ${data.title}`} status={data.status} kpis={[
        { label: "Priority", value: data.priority },
        { label: "Estimated cost", value: data.estimatedCostCents ?? "—" },
        { label: "Actual cost", value: String(data.actualCostCents) },
      ]} actions={canMutateOps(user.role) ? (
        <ActionsMenu>
          {data.status === "open" ? <button type="button" onClick={() => transition("in_progress")}>Start</button> : null}
          {data.status === "in_progress" ? <button type="button" onClick={() => transition("completed")}>Complete</button> : null}
          {data.status !== "cancelled" && data.status !== "completed" ? <button type="button" onClick={() => transition("cancelled", window.prompt("Cancellation reason") ?? "")}>Cancel</button> : null}
        </ActionsMenu>
      ) : null} />
      <p>{data.description ?? "No description."}</p>
      <p>Asset: <Link to={`/assets/${data.assetId}`}>{data.assetId}</Link></p>
      {data.spaceId ? <p>Space: <Link to={`/spaces/${data.spaceId}`}>{data.spaceId}</Link></p> : null}
      <h2>Activity</h2>
      <ActivityFeed items={activity} />
    </section>
  );
}
