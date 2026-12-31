import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ActionsMenu } from "../../components/ActionsMenu";
import { DossierHeader } from "../../components/DossierHeader";
import { canAdmin, canMutate, formatArea, formatDate, formatMoney, labelFor } from "../../format";
import { EmptyState, ErrorState, LoadingState } from "../../components/LoadState";
import { RecordLink } from "../../components/RecordLink";
import { EditAssetDrawer, EditEntityDrawer, EditSpaceDrawer } from "./EditDrawers";
import { AssetFinancialsPanel, EntityLedgerPanel, SpaceFinancialsPanel } from "../ledger/FinancialPanels";
import { SplitStepper } from "../atlas/SplitStepper";
import { MergeStepper } from "../atlas/MergeStepper";
import { DocumentsPanel } from "../vault/DocumentsPanel";
import { UploadDrawer } from "../vault/UploadDrawer";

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
  const [uploadOpen, setUploadOpen] = useState(false);
  const activity = useActivity("holding_entity", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/entities/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Admin", to: "/admin" }, { label: data.legalName }]} />
      <DossierHeader title={data.legalName} status="active" kpis={[
        { label: "Assets", value: String(data.assets?.length ?? 0) },
        { label: "Portfolio", value: data.portfolioName ?? data.portfolio?.name ?? "None" },
        { label: "Tax jurisdiction", value: data.taxJurisdiction ?? "—" },
      ]} actions={canAdmin(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Holding Entity</button>
        </ActionsMenu>
      ) : null} />
      <Tabs tabs={["Overview", "Assets", "Ownership", "Ledger", "Documents", "Activity"]} current={tab} onChange={setTab} />
      {tab === "Overview" ? <p>{data.notes ?? "No notes."}</p> : null}
      {tab === "Assets" ? <ul>{data.assets?.map((asset: any) => <li key={asset.id}><Link to={`/assets/${asset.id}`}>{asset.name}</Link></li>)}</ul> : null}
      {tab === "Ownership" ? (
        (data.ownershipSplits ?? []).length === 0 ? <EmptyState>No ownership split recorded.</EmptyState> : (
          <table>
            <thead><tr><th>Owner</th><th>Share</th></tr></thead>
            <tbody>
              {(data.ownershipSplits ?? []).map((split: any, index: number) => (
                <tr key={index}>
                  <td>{split.partyId ? <a href={`/parties/${split.partyId}`}>{split.name ?? split.partyName ?? "Owner"}</a> : (split.name ?? "Owner")}</td>
                  <td className="num">{((Number(split.percentBps ?? 0)) / 100).toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : null}
      {tab === "Ledger" && id ? <EntityLedgerPanel entityId={id} /> : null}
      {tab === "Documents" ? <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="holding entity" role={user.role} onUpload={() => setUploadOpen(true)} /> : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <EditEntityDrawer open={editOpen} entity={data} onClose={() => setEditOpen(false)} onSaved={reload} />
      <UploadDrawer open={uploadOpen} onClose={() => setUploadOpen(false)} defaultEntityId={id} suggestedTarget={id ? { targetType: "holding_entity", targetId: id, label: data.legalName } : undefined} suggestedLabel={data.legalName} />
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
  const [uploadOpen, setUploadOpen] = useState(false);
  const [history, setHistory] = useState<any>(null);
  const [summary, setSummary] = useState<any>(null);
  const [summaryError, setSummaryError] = useState(false);
  const activity = useActivity("asset", id);
  async function loadSummary() {
    if (!id) return;
    try {
      setSummary(await api.get(`/api/v1/assets/${id}/summary`));
      setSummaryError(false);
    } catch {
      setSummaryError(true);
    }
  }
  useEffect(() => {
    if (!id) return;
    api.get(`/api/v1/assets/${id}`).then(setData);
    api.get<{ items: any[] }>(`/api/v1/assets/${id}/space-tree`).then((result) => {
      setTree(result.items);
      const count = (nodes: any[]): number => nodes.reduce((sum, node) => sum + 1 + count(node.children ?? []), 0);
      setSpaceCount(count(result.items));
    });
    api.get<{ items: any[] }>("/api/v1/agreements?limit=200").then((result) => setAgreements(result.items));
    api.get(`/api/v1/assets/${id}/spatial-history`).then(setHistory).catch(() => setHistory(null));
    void loadSummary();
  }, [id]);
  if (!data) return <LoadingState />;
  const related = agreements.filter((item) => item.spaces?.some((space: any) => space.assetId === id));
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Assets", to: "/assets" }, { label: data.name }]} />
      <DossierHeader title={data.name} status={data.status} kpis={[
        { label: "Holding Entity", value: summary?.holdingEntityName ?? "—" },
        { label: "Address", value: data.address ?? "—" },
        { label: "Total area", value: summary?.totalAreaSqFt != null ? formatArea(summary.totalAreaSqFt) : "Area not recorded" },
        { label: "Occupancy", value: summary ? `${labelFor(summary.occupancy)} · ${summary.occupancySummary}` : "—" },
        { label: "Spaces", value: String(summary?.spaceCount ?? spaceCount) },
        { label: "Monthly rent", value: summary?.monthlyRentByCurrency ? Object.entries(summary.monthlyRentByCurrency).map(([currency, cents]) => formatMoney(Number(cents), currency)).join(" · ") || "—" : "—" },
        { label: "Outstanding", value: summary?.outstandingByCurrency ? Object.entries(summary.outstandingByCurrency).map(([currency, cents]) => formatMoney(Number(cents), currency)).join(" · ") || "—" : "—" },
      ]} mapAction={<Link className="button" to={`/assets/atlas?select=asset:${data.id}`}>View on map</Link>} actions={canMutate(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Asset</button>
          {!data.hasLocation ? <Link to={`/assets/atlas?select=asset:${data.id}`}>Set location</Link> : null}
        </ActionsMenu>
      ) : null} />
      {!data.hasLocation ? <p>{data.name} has no map location yet.</p> : null}
      <Tabs tabs={["Overview", "Spaces", "Agreements", "Financials", "Documents", "Operations", "Activity"]} current={tab} onChange={setTab} />
      {tab === "Overview" ? (
        <div className="stack">
          {summaryError ? <ErrorState section="overview" onRetry={() => void loadSummary()} /> : null}
          <p>{data.address ?? "No address"} · <Link to={`/entities/${data.holdingEntityId}`}>{summary?.holdingEntityName ?? "Holding Entity"}</Link></p>
          <p>Current tenants: {(summary?.tenants ?? []).map((tenant: any) => <Link key={tenant.id} to={`/parties/${tenant.id}`}>{tenant.displayName} </Link>)}</p>
          {history ? <p>Spatial versions: {history.versions?.length ?? 0}</p> : null}
        </div>
      ) : null}
      {tab === "Spaces" ? <SpaceTree nodes={tree} /> : null}
      {tab === "Agreements" ? (
        <div className="stack">
          <h2>Active & upcoming</h2>
          {(summary?.agreements?.current ?? related.filter((item) => item.status === "active" || item.status === "draft")).length === 0 ? <EmptyState>No agreements recorded for this property.</EmptyState> : (
            <ul>{(summary?.agreements?.current ?? related).map((item: any) => (
              <li key={item.id}><RecordLink to={`/agreements/${item.id}`} label={item.code} /> · {item.tenant ?? "—"} · {(item.spaces ?? []).map((space: any) => space.code ? `${space.code} ${space.name ?? ""}`.trim() : space.spaceCode).filter(Boolean).join(", ") || "—"} · {formatDate(item.startDate)} – {formatDate(item.endDate)} · {formatMoney(item.rentCents ?? item.baseRentCents, item.currency)} · {labelFor(item.status)}</li>
            ))}</ul>
          )}
          <h2>Historical</h2>
          {(summary?.agreements?.historical ?? []).length === 0 ? <EmptyState>No historical agreements recorded for this property.</EmptyState> : (
            <ul>{(summary?.agreements?.historical ?? []).map((item: any) => (
              <li key={item.id}><Link to={`/agreements/${item.id}`}>{item.code}</Link> · {item.tenant ?? "—"} · {(item.spaces ?? []).map((space: any) => `${space.code ?? ""} ${space.name ?? ""}`.trim()).filter(Boolean).join(", ") || "—"} · {formatDate(item.startDate)} – {formatDate(item.endDate)} · {formatMoney(item.rentCents, item.currency)} · {labelFor(item.status)}</li>
            ))}</ul>
          )}
        </div>
      ) : null}
      {tab === "Financials" && id ? (
        <>
          {summaryError ? <ErrorState section="financials" onRetry={() => void loadSummary()} /> : null}
          <AssetFinancialsPanel assetId={id} summary={summary} />
        </>
      ) : null}
      {tab === "Documents" ? <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="property" role={user.role} onUpload={() => setUploadOpen(true)} /> : null}
      {tab === "Operations" ? ((data.operations?.workOrders ?? []).length === 0 ? <EmptyState>No work orders for this asset.</EmptyState> : <ul>{data.operations?.workOrders?.map((item: any) => <li key={item.id}><Link to={`/operations/work-orders/${item.id}`}>{item.number} {item.title}</Link></li>)}</ul>) : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <EditAssetDrawer open={editOpen} asset={data} onClose={() => setEditOpen(false)} onSaved={() => api.get(`/api/v1/assets/${id}`).then(setData)} />
      <UploadDrawer open={uploadOpen} onClose={() => setUploadOpen(false)} defaultEntityId={data.holdingEntityId} suggestedTarget={id ? { targetType: "asset", targetId: id, label: data.name } : undefined} suggestedLabel={data.name} />
    </section>
  );
}

function SpaceTree({ nodes }: { nodes: any[] }): ReactNode {
  return (
    <ul>
      {nodes.map((node) => (
        <li key={node.id}>
          <RecordLink to={`/spaces/${node.id}`} label={`${node.code} ${node.name}`} />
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
  const [splitOpen, setSplitOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [history, setHistory] = useState<any>(null);
  const [siblings, setSiblings] = useState<any[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [summaryError, setSummaryError] = useState(false);
  const activity = useActivity("space", id);
  async function loadSummary() {
    if (!id) return;
    try {
      setSummary(await api.get(`/api/v1/spaces/${id}/summary`));
      setSummaryError(false);
    } catch {
      setSummaryError(true);
    }
  }
  useEffect(() => {
    if (!id) return;
    api.get(`/api/v1/spaces/${id}`).then((space: any) => {
      setData(space);
      api.get(`/api/v1/assets/${space.assetId}`).then(setAsset);
    });
    api.get<{ items: any[] }>("/api/v1/agreements?limit=200").then((result) => setAgreements(result.items));
    api.get(`/api/v1/spaces/${id}/spatial-history`).then(setHistory).catch(() => setHistory(null));
    api.get(`/api/v1/spaces/${id}`).then((space: any) => {
      api.get<{ items: any[] }>(`/api/v1/spaces?assetId=${space.assetId}&limit=200`).then((page) => {
        setSiblings(page.items.filter((item) => item.id !== space.id && (item.parentSpaceId ?? null) === (space.parentSpaceId ?? null)));
      });
    }).catch(() => setSiblings([]));
    void loadSummary();
  }, [id]);
  if (!data) return <LoadingState />;
  const related = agreements.filter((item) => item.spaces?.some((space: any) => space.id === id));
  const retiredAsOf = data.retiredAt
    ? new Date(Date.parse(`${data.retiredAt}T00:00:00Z`) - 86400000).toISOString().slice(0, 10)
    : null;
  const mapHref = data.status === "retired" && retiredAsOf
    ? `/assets/atlas?select=space:${data.id}&asOf=${retiredAsOf}`
    : `/assets/atlas?select=space:${data.id}`;
  return (
    <section className="stack">
      <Breadcrumbs items={[
        { label: "Assets", to: "/assets" },
        { label: asset?.name ?? "Asset", to: `/assets/${data.assetId}` },
        { label: data.code },
      ]} />
      <DossierHeader title={`${data.code} ${data.name}`} status={data.status} kpis={[
        { label: "Property", value: summary?.assetName ?? asset?.name ?? "—" },
        { label: "Type", value: labelFor(data.spaceType) },
        { label: "Area", value: summary?.totalAreaSqFt != null || data.areaSqFt != null ? formatArea(summary?.totalAreaSqFt ?? data.areaSqFt) : "Area not recorded" },
        { label: "Occupancy", value: summary ? `${labelFor(summary.occupancy)}${summary.occupancySummary ? ` · ${summary.occupancySummary}` : ""}` : "—" },
        { label: "Exclusive", value: data.isExclusive ? "Yes" : "No" },
      ]} mapAction={<Link className="button" to={mapHref}>View on map</Link>} actions={canMutate(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit Space</button>
          {data.status !== "retired" ? <button type="button" onClick={() => setSplitOpen(true)}>Split space</button> : null}
          {data.status !== "retired" ? <button type="button" onClick={() => setMergeOpen(true)}>Merge with…</button> : null}
        </ActionsMenu>
      ) : null} />
      {data.status === "retired" ? <p>Retired {formatDate(data.retiredAt)}</p> : null}
      <Tabs tabs={["Overview", "Sub-Spaces", "Current & Past Agreements", "Financials", "Documents", "Operations", "Activity"]} current={tab} onChange={setTab} />
      {tab === "Overview" ? (
        <div className="stack">
          {summaryError ? <ErrorState section="overview" onRetry={() => void loadSummary()} /> : null}
          <p>Path: <Link to={`/assets/${data.assetId}`}>{summary?.assetName ?? asset?.name}</Link>{(summary?.parentPath ?? []).map((item: any) => <> · <Link key={item.id} to={`/spaces/${item.id}`}>{item.code} {item.name}</Link></>)}</p>
          <p>Current tenants: {(summary?.tenants ?? []).join(", ") || "—"}</p>
          <p>Current agreement: {summary?.currentAgreement ? <Link to={`/agreements/${summary.currentAgreement.id}`}>{summary.currentAgreement.code}</Link> : "—"} · ends {formatDate(summary?.currentAgreement?.endDate)}</p>
          <p>Effective from {formatDate(data.effectiveFrom)} to {data.effectiveTo ? formatDate(data.effectiveTo) : "open"}</p>
          <p>Predecessors: {data.predecessors?.map((item: any) => <Link key={item.id} to={`/spaces/${item.id}`}>{item.code}</Link>) ?? "None"}</p>
          <p>Successors: {data.successors?.map((item: any) => <Link key={item.id} to={`/spaces/${item.id}`}>{item.code} </Link>) ?? "None"}</p>
          <h2>Spatial history</h2>
          <ol>{history?.versions?.map((item: any) => <li key={item.id}>v{item.versionNumber} {labelFor(item.changeKind)} · {formatDate(item.effectiveFrom)} · {item.reason ?? "—"}</li>)}</ol>
        </div>
      ) : null}
      {tab === "Sub-Spaces" ? <ul>{data.children?.map((child: any) => <li key={child.id}><Link to={`/spaces/${child.id}`}>{child.code} {child.name}</Link></li>)}</ul> : null}
      {tab === "Current & Past Agreements" ? (
        <div className="stack">
          <h2>Current</h2>
          {(summary?.agreements?.current ?? related.filter((item) => item.status === "active")).length === 0 ? <EmptyState>No agreements recorded for this space.</EmptyState> : (
            <ul>{(summary?.agreements?.current ?? related).map((item: any) => (
              <li key={item.id}><Link to={`/agreements/${item.id}`}>{item.code}</Link> · {labelFor(item.status)}{item.inSpace ? ` · In ${item.inSpace}` : ""}</li>
            ))}</ul>
          )}
          <h2>Past</h2>
          {(summary?.agreements?.historical ?? related.filter((item) => item.status !== "active")).length === 0 ? <EmptyState>No past agreements recorded for this space.</EmptyState> : (
            <ul>{(summary?.agreements?.historical ?? []).map((item: any) => (
              <li key={item.id}><Link to={`/agreements/${item.id}`}>{item.code}</Link> · {item.tenant ?? "—"} · {formatDate(item.startDate)} – {formatDate(item.endDate)} · {formatMoney(item.rentCents, item.currency)} · {labelFor(item.status)}{item.inSpace ? ` · In ${item.inSpace}` : ""}</li>
            ))}</ul>
          )}
        </div>
      ) : null}
      {tab === "Financials" && id ? (
        <>
          {summaryError ? <ErrorState section="financials" onRetry={() => void loadSummary()} /> : null}
          <SpaceFinancialsPanel spaceId={id} summary={summary} />
        </>
      ) : null}
      {tab === "Documents" ? <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="space" role={user.role} onUpload={() => setUploadOpen(true)} historicalDocuments={data.historicalDocuments} /> : null}
      {tab === "Operations" ? ((data.operations?.workOrders ?? []).length === 0 ? <EmptyState>No work orders for this space.</EmptyState> : <ul>{data.operations?.workOrders?.map((item: any) => <li key={item.id}><Link to={`/operations/work-orders/${item.id}`}>{item.number} {item.title}</Link></li>)}</ul>) : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <UploadDrawer open={uploadOpen} onClose={() => setUploadOpen(false)} defaultEntityId={data.holdingEntityId} suggestedTarget={id ? { targetType: "space", targetId: id, label: data.code } : undefined} suggestedLabel={`${data.code} ${data.name}`} />
      <EditSpaceDrawer open={editOpen} space={data} onClose={() => setEditOpen(false)} onSaved={() => api.get(`/api/v1/spaces/${id}`).then(setData)} />
      <SplitStepper open={splitOpen} space={data} onClose={() => setSplitOpen(false)} />
      <MergeStepper open={mergeOpen} space={data} siblings={siblings} onClose={() => setMergeOpen(false)} />
    </section>
  );
}
