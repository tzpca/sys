import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { canMutate } from "../../format";
import { EditPartyDrawer } from "../assets/EditDrawers";
import { PartyFinancialsPanel } from "../ledger/FinancialPanels";
import { DocumentsPanel } from "../vault/DocumentsPanel";
import { UploadDrawer } from "../vault/UploadDrawer";

export function PartyDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Profile");
  const [activity, setActivity] = useState<any[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  async function reload() {
    if (!id) return;
    setData(await api.get(`/api/v1/parties/${id}`));
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=party&targetId=${id}`);
    setActivity(feed.items);
  }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Parties", to: "/parties" }, { label: data.displayName }]} />
      <p><Link to={`/assets/atlas?select=party:${data.id}`}>View on map</Link></p>
      <DossierHeader title={data.displayName} status={data.kind} kpis={[
        { label: "Roles", value: String(data.roles?.length ?? 0) },
        { label: "Agreements", value: String(data.agreements?.length ?? 0) },
        { label: "Email", value: data.email ?? "—" },
      ]} actions={canMutate(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Party</button>
        </ActionsMenu>
      ) : null} />
      <div className="tabs">
        {["Profile", "Roles & Agreements", "Financials", "Work Orders", "COIs & Docs", "Activity"].map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Profile" ? (
        <div className="stack">
          <p>Phone: {data.phone ?? "None"}</p>
          <p>Address: {data.address ?? "None"}</p>
        </div>
      ) : null}
      {tab === "Roles & Agreements" ? (
        <div>
          <ul>{data.roles?.map((role: any) => <li key={role.id}>{role.role}</li>)}</ul>
          <ul>{data.agreements?.map((item: any) => (
            <li key={`${item.id}-${item.role}`}>
              <Link to={`/agreements/${item.id}`}>{item.code}</Link> ({item.status}, {item.role})
            </li>
          ))}</ul>
        </div>
      ) : null}
      {tab === "Financials" && id ? <PartyFinancialsPanel partyId={id} /> : null}
      {tab === "Work Orders" ? <ul>{data.operations?.workOrders?.map((item: any) => <li key={item.id}><Link to={`/operations/work-orders/${item.id}`}>{item.number} {item.title}</Link></li>)}</ul> : null}
      {tab === "COIs & Docs" ? (
        <div className="stack">
          <ul>{data.operations?.cois?.map((item: any) => <li key={item.id}><Link to={`/operations/coi/${item.id}`}>{item.policyNumber}</Link> · {item.status}</li>)}</ul>
          <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="party" role={user.role} onUpload={() => setUploadOpen(true)} />
        </div>
      ) : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <EditPartyDrawer open={editOpen} party={data} onClose={() => setEditOpen(false)} onSaved={reload} />
      <UploadDrawer open={uploadOpen} onClose={() => setUploadOpen(false)} suggestedTarget={id ? { targetType: "party", targetId: id, label: data.displayName } : undefined} suggestedLabel={data.displayName} />
    </section>
  );
}
