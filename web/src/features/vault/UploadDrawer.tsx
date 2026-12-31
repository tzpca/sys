import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { DuplicateWarning } from "./DuplicateWarning";

interface Entity { id: string; legalName: string }

export function UploadDrawer({
  open,
  onClose,
  defaultEntityId,
  suggestedTarget,
  suggestedLabel,
}: {
  open: boolean;
  onClose: () => void;
  defaultEntityId?: string;
  suggestedTarget?: { targetType: string; targetId: string; label?: string };
  suggestedLabel?: string;
}) {
  const [entities, setEntities] = useState<Entity[]>([]);
  const [entityId, setEntityId] = useState(defaultEntityId ?? "");
  const [config, setConfig] = useState<{ maxUploadBytes: number; acceptedContentTypes: string[] } | null>(null);
  const [results, setResults] = useState<Array<{ name: string; status: string; id?: string; version?: number; error?: string; duplicates?: any[] }>>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.get<{ items: Entity[] }>("/api/v1/entities?limit=200").then((page) => {
      setEntities(page.items);
      if (!entityId && page.items.length === 1) setEntityId(page.items[0].id);
      if (defaultEntityId) setEntityId(defaultEntityId);
    }).catch(() => undefined);
    api.get<any>("/api/v1/documents/config").then(setConfig).catch(() => undefined);
  }, [open, defaultEntityId]);

  async function uploadFiles(files: FileList | File[]) {
    if (!entityId) return;
    setBusy(true);
    const next = [...results];
    for (const file of Array.from(files)) {
      const row = { name: file.name, status: "Uploading" };
      next.push(row);
      setResults([...next]);
      try {
        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = "";
        bytes.forEach((b) => { binary += String.fromCharCode(b); });
        const contentBase64 = btoa(binary);
        const created = await api.postFinancial<any>("/api/v1/triage", {
          holdingEntityId: entityId,
          fileName: file.name,
          contentBase64,
          contentType: file.type || undefined,
          suggestedTarget,
        });
        row.status = "Uploaded";
        (row as any).id = created.id;
        (row as any).version = created.version;
        (row as any).duplicates = created.duplicates;
      } catch (error) {
        row.status = "Failed";
        (row as any).error = error instanceof Error ? error.message : "Upload failed";
      }
      setResults([...next]);
    }
    setBusy(false);
  }

  return (
    <Drawer title="Upload document" open={open} onClose={onClose}>
      <div className="stack">
        <p>Accepted files: PDF, PNG, JPEG, and WebP. Maximum size {config ? `${Math.round(config.maxUploadBytes / (1024 * 1024))} MiB` : "10 MiB"}.</p>
        {suggestedLabel ? <p>Will be suggested for: {suggestedLabel}</p> : null}
        <label>
          Holding Entity
          <select value={entityId} onChange={(event) => setEntityId(event.target.value)}>
            <option value="">Select a Holding Entity</option>
            {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
          </select>
        </label>
        <label
          className="banner"
          onDragOver={(event) => event.preventDefault()}
          onDrop={(event) => {
            event.preventDefault();
            if (event.dataTransfer.files.length) void uploadFiles(event.dataTransfer.files);
          }}
        >
          Drop files here or choose files
          <input
            type="file"
            accept="application/pdf,image/png,image/jpeg,image/webp"
            capture="environment"
            multiple
            onChange={(event) => {
              if (event.target.files?.length) void uploadFiles(event.target.files);
            }}
          />
        </label>
        {busy ? <p>Uploading…</p> : null}
        <ul>
          {results.map((item, index) => (
            <li key={`${item.name}-${index}`}>
              {item.name}: {item.status}
              {item.error ? ` — ${item.error}` : ""}
              {item.id ? <> · <Link to={`/vault/triage/${item.id}`}>Review this file</Link></> : null}
              <DuplicateWarning
                duplicates={item.duplicates}
                onReject={item.id && item.duplicates?.length ? () => {
                  void api.post(`/api/v1/triage/${item.id}/reject`, { expectedVersion: item.version ?? 1, reason: "Rejected as duplicate" }).then(() => {
                    setResults((current) => current.map((entry) => entry.id === item.id ? { ...entry, status: "Rejected as duplicate" } : entry));
                  });
                } : undefined}
              />
            </li>
          ))}
        </ul>
        {results.some((item) => item.id) ? <Link to="/vault?section=triage">Go to Triage Inbox</Link> : null}
      </div>
    </Drawer>
  );
}
