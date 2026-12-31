import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ConfirmDrawer } from "../../components/ConfirmDrawer";
import { DossierHeader } from "../../components/DossierHeader";
import { Drawer } from "../../components/Drawer";
import { canUpload } from "./labels";
import { RecordPicker } from "../../components/RecordPicker";
import { formatTimestamp, labelFor } from "../../format";
import { downloadSigned, FilePreview } from "./FilePreview";

export function VaultDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [editOpen, setEditOpen] = useState(false);
  const [linksOpen, setLinksOpen] = useState(false);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [reason, setReason] = useState("");
  const [linkType, setLinkType] = useState("asset");
  const [linkId, setLinkId] = useState("");
  const [removeReason, setRemoveReason] = useState("");
  const [removeLinkId, setRemoveLinkId] = useState("");
  const [removeOpen, setRemoveOpen] = useState(false);
  const [replaceName, setReplaceName] = useState("");
  const [replaceFile, setReplaceFile] = useState<File | null>(null);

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
  const activeLinks = (data.links ?? []).filter((link: any) => !link.removedAt);

  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Document Vault", to: "/vault?section=vault" }, { label: data.title }]} />
      <DossierHeader title={data.title} status={data.status} kpis={[
        { label: "Category", value: labelFor(data.category) },
        { label: "Reference", value: data.reference ?? "—" },
        { label: "Version", value: String(data.currentVersionNumber) },
      ]} actions={canUpload(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setEditOpen(true)}>Edit details</button>
          <button type="button" onClick={() => setLinksOpen(true)}>Manage links</button>
          <button type="button" onClick={() => setReplaceOpen(true)}>Upload replacement version</button>
          {current ? <button type="button" onClick={() => downloadSigned(`/api/v1/vault/documents/${id}/versions/${current.id}/file-access`)}>Download</button> : null}
          <button type="button" onClick={() => { setReason(""); setArchiveOpen(true); }}>{data.status === "active" ? "Archive" : "Restore"}</button>
        </ActionsMenu>
      ) : current ? (
        <button type="button" onClick={() => downloadSigned(`/api/v1/vault/documents/${id}/versions/${current.id}/file-access`)}>Download</button>
      ) : null} />
      {current ? <FilePreview accessPath={`/api/v1/vault/documents/${id}/versions/${current.id}/file-access`} contentType={current.contentType} /> : null}
      <h2>Linked records</h2>
      <ul>
        {activeLinks.map((link: any) => (
          <li key={link.id}>
            <Link to={hrefFor(link)}>{link.label ?? labelFor(link.targetType)}</Link>
            {canUpload(user.role) ? (
              <button type="button" onClick={() => { setRemoveLinkId(link.id); setRemoveReason(""); setRemoveOpen(true); }}>Remove</button>
            ) : null}
          </li>
        ))}
      </ul>
      <h2>Versions</h2>
      <ol>{data.versions?.map((version: any) => <li key={version.id}>v{version.versionNumber} · {version.fileName ?? "Untitled file"} · {formatTimestamp(version.createdAt)}</li>)}</ol>
      <h2>Activity</h2>
      <ActivityFeed items={activity} />
      <Drawer title="Edit document details" open={editOpen} onClose={() => setEditOpen(false)}>
        <div className="stack">
          <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
          <button type="button" className="primary" onClick={async () => {
            await api.patch(`/api/v1/vault/documents/${id}`, { expectedVersion: data.version, title });
            setEditOpen(false);
            await reload();
          }}>Save</button>
        </div>
      </Drawer>
      <ConfirmDrawer
        title="Manage links"
        open={linksOpen}
        onClose={() => setLinksOpen(false)}
        summary={`Update links on ${data.title}.`}
        confirmLabel="Save links"
        onConfirm={async () => {
          await api.patch(`/api/v1/vault/documents/${id}`, {
            expectedVersion: data.version,
            addLinks: linkId ? [{ targetType: linkType, targetId: linkId }] : [],
            removeLinks: [],
          });
          await reload();
        }}
      >
        <label>Link type
          <select value={linkType} onChange={(event) => { setLinkType(event.target.value); setLinkId(""); }}>
            {["holding_entity", "asset", "space", "party", "agreement"].map((value) => <option key={value} value={value}>{labelFor(value)}</option>)}
          </select>
        </label>
        <RecordPicker label="Record" targetType={linkType} value={linkId} onChange={setLinkId} holdingEntityId={data.holdingEntityId} />
      </ConfirmDrawer>
      <ConfirmDrawer
        title="Remove link"
        open={removeOpen}
        onClose={() => setRemoveOpen(false)}
        summary="Remove this link from the document."
        confirmLabel="Remove"
        onConfirm={async () => {
          if (!removeReason.trim()) throw new Error("A reason is required");
          const link = activeLinks.find((item: any) => item.id === removeLinkId);
          await api.patch(`/api/v1/vault/documents/${id}`, {
            expectedVersion: data.version,
            removeLinks: [{ targetType: link?.targetType, targetId: link?.targetId, reason: removeReason }],
          });
          await reload();
        }}
      >
        <label>Remove reason<input value={removeReason} onChange={(event) => setRemoveReason(event.target.value)} /></label>
      </ConfirmDrawer>
      <ConfirmDrawer
        title="Upload replacement version"
        open={replaceOpen}
        onClose={() => setReplaceOpen(false)}
        summary="The replacement file will go to the Triage Inbox and become a new version only after approval."
        confirmLabel="Upload replacement"
        onConfirm={async () => {
          if (!replaceFile) throw new Error("Choose a file");
          const buffer = await replaceFile.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = "";
          bytes.forEach((b) => { binary += String.fromCharCode(b); });
          await api.postFinancial(`/api/v1/vault/documents/${id}/versions`, {
            fileName: replaceName || replaceFile.name,
            contentBase64: btoa(binary),
          });
        }}
      >
        <label>Replacement file<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(event) => {
          const file = event.target.files?.[0] ?? null;
          setReplaceFile(file);
          setReplaceName(file?.name ?? "");
        }} /></label>
      </ConfirmDrawer>
      <ConfirmDrawer
        title={data.status === "active" ? "Archive document" : "Restore document"}
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        summary={`${data.status === "active" ? "Archive" : "Restore"} ${data.title}.`}
        confirmLabel={data.status === "active" ? "Archive" : "Restore"}
        onConfirm={async () => {
          if (!reason.trim()) throw new Error("A reason is required");
          await api.post(`/api/v1/vault/documents/${id}/${data.status === "active" ? "archive" : "restore"}`, {
            expectedVersion: data.version,
            reason,
          });
          await reload();
        }}
      >
        <label>Reason<input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      </ConfirmDrawer>
    </section>
  );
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
