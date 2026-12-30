import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ActionsMenu } from "../../components/ActionsMenu";
import { DossierHeader } from "../../components/DossierHeader";
import { canAdmin, canMutate } from "../../format";
import { EditAssetDrawer, EditEntityDrawer, EditSpaceDrawer } from "./EditDrawers";

function Tabs({ tabs, current, onChange }: { tabs: string[]; current: string; onChange: (tab: string) => void }) {
  return (
    <div className="tabs">
      {tabs.map((tab) => (
        <button key={tab} type="button" className={current === tab ? "active" : ""} onClick={() => onChange(tab)}>{tab}</button>
      ))}
    </div>
  );
}

function useActivity(targetType: string, targetId: string | undefined, agreementId?: string) {
  const [items, setItems] = useState<Array<{ id: string; summary: string; occurredAt: string; source?: string }>>([]);
  useEffect(() => {
    if (!targetId) return;
    const params = new URLSearchParams({ targetType, targetId });
    if (agreementId) params.set("agreementId", agreementId);
    api.get<{ items: typeof items }>(`/api/v1/activity?${params}`).then((data) => setItems(data.items));
  }, [targetType, targetId, agreementId]);
  return items;
}

export function EntityDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Overview");
  const [editOpen, setEditOpen] = useState(false);
  const activity = useActivity("holding_entity", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/entities/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Admin", to: "/admin" }, { label: data.legalName }]} />
      <DossierHeader title={data.legalName} status="active" kpis={[
        { label: "Assets", value: String(data.assets?.length ?? 0) },
        { label: "Portfolio", value: data.portfolioId ?? "None" },
        { label: "Tax jurisdiction", value: data.taxJurisdiction ?? "—" },
      ]} actions={canAdmin(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Holding Entity</button>
        </ActionsMenu>
      ) : null} />
      <Tabs tabs={["Overview", "Assets", "Ownership", "Ledger", "Activity"]} current={tab} onChange={setTab} />
      {tab === "Overview" ? <p>{data.notes ?? "No notes."}</p> : null}
      {tab === "Assets" ? <ul>{data.assets?.map((asset: any) => <li key={asset.id}><Link to={`/assets/${asset.id}`}>{asset.name}</Link></li>)}</ul> : null}
      {tab === "Ownership" ? <pre>{JSON.stringify(data.ownershipSplits, null, 2)}</pre> : null}
      {tab === "Ledger" ? <p><Link to="/ledger">Open Ledger</Link> for accounts, periods, and journal entries for this Holding Entity.</p> : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <EditEntityDrawer open={editOpen} entity={data} onClose={() => setEditOpen(false)} onSaved={reload} />
    </section>
  );
}

export function AssetDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [tree, setTree] = useState<any[]>([]);
  const [spaceCount, setSpaceCount] = useState(0);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [tab, setTab] = useState("Overview");
  const [editOpen, setEditOpen] = useState(false);
  const activity = useActivity("asset", id);
  useEffect(() => {
    if (!id) return;
    api.get(`/api/v1/assets/${id}`).then(setData);
    api.get<{ items: any[] }>(`/api/v1/assets/${id}/space-tree`).then((result) => {
      setTree(result.items);
      const count = (nodes: any[]): number => nodes.reduce((sum, node) => sum + 1 + count(node.children ?? []), 0);
      setSpaceCount(count(result.items));
    });
    api.get<{ items: any[] }>("/api/v1/agreements?limit=200").then((result) => setAgreements(result.items));
  }, [id]);
  if (!data) return <p>Loading…</p>;
  const related = agreements.filter((item) => item.spaces?.some((space: any) => space.assetId === id));
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Assets", to: "/assets" }, { label: data.name }]} />
      <DossierHeader title={data.name} status={data.status} kpis={[
        { label: "Class", value: data.assetClass },
        { label: "Currency", value: data.currency },
        { label: "Spaces", value: String(spaceCount) },
      ]} actions={canMutate(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Asset</button>
        </ActionsMenu>
      ) : null} />
      <Tabs tabs={["Overview", "Spaces", "Agreements", "Financials", "Activity"]} current={tab} onChange={setTab} />
      {tab === "Overview" ? <p>{data.address ?? "No address"} · <Link to={`/entities/${data.holdingEntityId}`}>Holding Entity</Link></p> : null}
      {tab === "Spaces" ? <SpaceTree nodes={tree} /> : null}
      {tab === "Agreements" ? <ul>{related.map((item) => <li key={item.id}><Link to={`/agreements/${item.id}`}>{item.code}</Link> ({item.status})</li>)}</ul> : null}
      {tab === "Financials" ? <p><Link to="/ledger">Open Ledger</Link> for charges and expenses linked to this Asset.</p> : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <EditAssetDrawer open={editOpen} asset={data} onClose={() => setEditOpen(false)} onSaved={() => api.get(`/api/v1/assets/${id}`).then(setData)} />
    </section>
  );
}

function SpaceTree({ nodes }: { nodes: any[] }): ReactNode {
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.id}>
          <Link to={`/spaces/${node.id}`}>{node.code} {node.name}</Link>
          {node.children?.length ? <SpaceTree nodes={node.children} /> : null}
        </li>
      ))}
    </ul>
  );
}

export function SpaceDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [asset, setAsset] = useState<any>(null);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [tab, setTab] = useState("Overview");
  const [editOpen, setEditOpen] = useState(false);
  const activity = useActivity("space", id);
  useEffect(() => {
    if (!id) return;
    api.get(`/api/v1/spaces/${id}`).then((space: any) => {
      setData(space);
      api.get(`/api/v1/assets/${space.assetId}`).then(setAsset);
    });
    api.get<{ items: any[] }>("/api/v1/agreements?limit=200").then((result) => setAgreements(result.items));
  }, [id]);
  if (!data) return <p>Loading…</p>;
  const related = agreements.filter((item) => item.spaces?.some((space: any) => space.id === id));
  return (
    <section className="stack">
      <Breadcrumbs items={[
        { label: "Assets", to: "/assets" },
        { label: asset?.name ?? "Asset", to: `/assets/${data.assetId}` },
        { label: data.code },
      ]} />
      <DossierHeader title={`${data.code} ${data.name}`} status={data.status} kpis={[
        { label: "Type", value: data.spaceType },
        { label: "Area (sq ft)", value: data.areaSqFt ?? "—" },
        { label: "Exclusive", value: data.isExclusive ? "Yes" : "No" },
      ]} actions={canMutate(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Space</button>
        </ActionsMenu>
      ) : null} />
      <Tabs tabs={["Overview", "Sub-Spaces", "Current & Past Agreements", "Financials", "Activity"]} current={tab} onChange={setTab} />
      {tab === "Overview" ? <p>Effective from {data.effectiveFrom} to {data.effectiveTo ?? "open"}</p> : null}
      {tab === "Sub-Spaces" ? <ul>{data.children?.map((child: any) => <li key={child.id}><Link to={`/spaces/${child.id}`}>{child.code} {child.name}</Link></li>)}</ul> : null}
      {tab === "Current & Past Agreements" ? <ul>{related.map((item) => <li key={item.id}><Link to={`/agreements/${item.id}`}>{item.code}</Link> ({item.status})</li>)}</ul> : null}
      {tab === "Financials" ? <p><Link to="/ledger">Open Ledger</Link> for charges and expenses linked to this Space.</p> : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <EditSpaceDrawer open={editOpen} space={data} onClose={() => setEditOpen(false)} onSaved={() => api.get(`/api/v1/spaces/${id}`).then(setData)} />
    </section>
  );
}
