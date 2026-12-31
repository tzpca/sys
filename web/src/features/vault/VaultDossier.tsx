import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { Drawer } from "../../components/Drawer";
import { canUpload } from "./labels";
import { downloadSigned, FilePreview } from "./FilePreview";

export function VaultDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");

  async function reload() {
    if (!id) return;
    const doc = await api.get<any>(`/api/v1/vault/documents/${id}`);
    setData(doc);
    setTitle(doc.title);
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=vault_document&targetId=${id}`);
    setActivity(feed.items);
  }

  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  const current = data.versions?.find((item: any) => item.versionNumber === data.currentVersionNumber) ?? data.versions?.[0];

  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Document Vault", to: "/vault?section=vault" }, { label: data.title }]} />
      <DossierHeader title={data.title} status={data.status} kpis={[
        { label: "Category", value: data.category },
        { label: "Reference", value: data.reference ?? "—" },
        { label: "Version", value: String(data.currentVersionNumber) },
      ]} actions={canUpload(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit details</button>
          {current ? <button type="button" onClick={() => downloadSigned(`/api/v1/vault/documents/${id}/versions/${current.id}/file-access`)}>Download</button> : null}
          {data.status === "active" ? <button type="button" onClick={async () => {
            const next = promptReason();
            if (!next) return;
            await api.post(`/api/v1/vault/documents/${id}/archive`, { expectedVersion: data.version, reason: next });
            await reload();
          }}>Archive</button> : <button type="button" onClick={async () => {
            const next = promptReason();
            if (!next) return;
            await api.post(`/api/v1/vault/documents/${id}/restore`, { expectedVersion: data.version, reason: next });
            await reload();
          }}>Restore</button>}
        </ActionsMenu>
      ) : current ? (
        <button type="button" onClick={() => downloadSigned(`/api/v1/vault/documents/${id}/versions/${current.id}/file-access`)}>Download</button>
      ) : null} />
      {current ? <FilePreview accessPath={`/api/v1/vault/documents/${id}/versions/${current.id}/file-access`} contentType={current.contentType} /> : null}
      <h2>Linked records</h2>
      <ul>
        {(data.links ?? []).filter((link: any) => !link.removedAt).map((link: any) => (
          <li key={link.id}><Link to={hrefFor(link)}>{link.targetType} {link.targetId}</Link></li>
        ))}
      </ul>
      <h2>Versions</h2>
      <ol>{data.versions?.map((version: any) => <li key={version.id}>v{version.versionNumber} · {version.fileName}</li>)}</ol>
      <h2>Activity</h2>
      <ActivityFeed items={activity} />
      <Drawer title="Edit document details" open={editOpen} onClose={() => setEditOpen(false)}>
        <div className="stack">
          <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <label>Reason for archive or restore<input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
          <button type="button" className="primary" onClick={async () => {
            await api.patch(`/api/v1/vault/documents/${id}`, { expectedVersion: data.version, title });
            setEditOpen(false);
            await reload();
          }}>Save</button>
        </div>
      </Drawer>
    </section>
  );
}

function promptReason(): string | null {
  return window.prompt("Reason") || null;
}

function hrefFor(link: { targetType: string; targetId: string }): string {
  const map: Record<string, string> = {
    holding_entity: `/entities/${link.targetId}`,
    asset: `/assets/${link.targetId}`,
    space: `/spaces/${link.targetId}`,
    party: `/parties/${link.targetId}`,
    agreement: `/agreements/${link.targetId}`,
    journal_entry: `/ledger/entries/${link.targetId}`,
    expense: `/ledger/expenses/${link.targetId}`,
    payment: `/ledger/payments/${link.targetId}`,
    work_order: `/operations/work-orders/${link.targetId}`,
    inspection: `/operations/inspections/${link.targetId}`,
    coi: `/operations/coi/${link.targetId}`,
  };
  return map[link.targetType] ?? "/vault?section=vault";
}
