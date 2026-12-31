import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { readVaultListSearch, vaultListSearchParams } from "../../../../src/modules/vault/approval-payload";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { canReviewTriage, canUpload, extractionLabel, reviewLabel } from "./labels";
import { formatDate, formatTimestamp, labelFor } from "../../format";
import { DuplicateWarning } from "./DuplicateWarning";
import { UploadDrawer } from "./UploadDrawer";

export function VaultPage({ user }: { user: AuthUser }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const defaultSection = user.role === "viewer" ? "vault" : "triage";
  const restored = readVaultListSearch(params);
  const section = restored.section ?? defaultSection;
  const [uploadOpen, setUploadOpen] = useState(params.get("upload") === "1");
  const [triage, setTriage] = useState<Page<any> | null>(null);
  const [rejected, setRejected] = useState<Page<any> | null>(null);
  const [docs, setDocs] = useState<Page<any> | null>(null);
  const [q, setQ] = useState(restored.q);
  const [error, setError] = useState<string | null>(null);
  const status = restored.status ?? "active";
  const selected = restored.selected;

  function writeParams(next: { section?: string; q?: string; status?: string; category?: string | null; selected?: string | null }, replace = false) {
    setParams(vaultListSearchParams({
      section: next.section ?? section,
      q: next.q ?? q,
      status: next.status ?? (section === "vault" || next.section === "vault" ? status : restored.status),
      category: next.category === undefined ? restored.category : next.category,
      selected: next.selected === undefined ? selected : next.selected,
    }), { replace });
  }

  function setSection(next: string) {
    writeParams({ section: next, selected: null });
  }

  async function reload() {
    try {
      if (canReviewTriage(user.role)) {
        setTriage(await api.get("/api/v1/triage?reviewState=awaiting_review&limit=50"));
        setRejected(await api.get("/api/v1/triage?reviewState=rejected&limit=50"));
      }
      const query = new URLSearchParams({ limit: "50", status });
      if (q) query.set("q", q);
      if (restored.category) query.set("category", restored.category);
      setDocs(await api.get(`/api/v1/vault/documents?${query}`));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load documents");
    }
  }

  useEffect(() => { setQ(restored.q); }, [restored.q]);
  useEffect(() => { void reload(); }, [section, q, status, restored.category]);
  useEffect(() => {
    if (restored.doc) navigate(`/vault/documents/${restored.doc}`, { replace: true });
  }, [restored.doc, navigate]);

  const waiting = triage?.total ?? 0;
  const title = useMemo(() => {
    if (section === "vault") return "Document Vault";
    if (section === "rejected") return "Rejected files";
    return "Triage Inbox";
  }, [section]);

  return (
    <section className="stack">
      <h1>Inbox & Vault</h1>
      <div className="tabs">
        {canReviewTriage(user.role) ? <button type="button" className={section === "triage" ? "active" : ""} onClick={() => setSection("triage")}>Triage Inbox</button> : null}
        <button type="button" className={section === "vault" ? "active" : ""} onClick={() => setSection("vault")}>Document Vault</button>
        {canReviewTriage(user.role) ? <button type="button" className={section === "rejected" ? "active" : ""} onClick={() => setSection("rejected")}>Rejected files</button> : null}
      </div>
      {user.role === "accountant_bookkeeper" && section === "triage" ? <p>Your Triage Inbox shows financial documents only.</p> : null}
      {section === "triage" ? <p>Uploaded files here have not been checked yet. They will not affect your records until someone reviews and approves them.</p> : null}
      {section === "vault" ? <p>Approved documents filed with your properties, tenants, agreements, and financial records.</p> : null}
      {canReviewTriage(user.role) ? (
        <p>
          <Link to="/vault?section=triage">{waiting === 1 ? "1 uploaded file waiting for your review" : `${waiting} uploaded files waiting for your review`}</Link>
        </p>
      ) : null}
      {canUpload(user.role) ? <button type="button" className="primary" onClick={() => setUploadOpen(true)}>Upload document</button> : null}
      {error ? <p>{error}</p> : null}
      <h2>{title}</h2>
      {section === "triage" ? (
        triage ? (
          <div className="stack">
            {triage.items.some((item) => item.duplicates?.length) ? (
              <p>One or more uploaded files match an existing file. Open the existing file or reject the duplicate.</p>
            ) : null}
            <DataTable
              columns={[{ key: "file", label: "File" }, { key: "state", label: "Status" }, { key: "uploaded", label: "Uploaded" }, { key: "open", label: "Review" }]}
              rows={triage.items.map((item) => ({
                file: (
                  <div>
                    {item.fileName ?? "Untitled file"}
                    <DuplicateWarning
                      duplicates={item.duplicates}
                      onReject={() => {
                        void api.post(`/api/v1/triage/${item.id}/reject`, { expectedVersion: item.version, reason: "Rejected as duplicate" }).then(() => reload());
                      }}
                    />
                  </div>
                ),
                state: item.extractionState === "failed" || item.extractionState === "manual" ? "Needs manual entry" : reviewLabel(item.reviewState) === "Ready for review" ? "Ready for review" : extractionLabel(item.extractionState),
                uploaded: formatTimestamp(item.createdAt ?? item.uploadedAt),
                open: <Link to={`/vault/triage/${item.id}`} aria-label={`Review this file ${item.fileName ?? "Untitled file"}`} onClick={() => writeParams({ selected: item.id })}>Review this file</Link>,
              }))}
            />
          </div>
        ) : <p>Loading inbox…</p>
      ) : null}
      {section === "rejected" ? (
        rejected ? (
          <DataTable
            columns={[{ key: "file", label: "File" }, { key: "reason", label: "Reason" }, { key: "open", label: "Open" }]}
            rows={rejected.items.map((item) => ({
              file: item.fileName ?? "Untitled file",
              reason: item.rejectionReason ?? "—",
              open: <Link to={`/vault/triage/${item.id}`}>Open rejected file</Link>,
            }))}
          />
        ) : <p>Loading rejected files…</p>
      ) : null}
      {section === "vault" ? (
        <div className="stack">
          <label>Search documents<input value={q} onChange={(event) => {
            const next = event.target.value;
            setQ(next);
            writeParams({ q: next, section: "vault" }, true);
          }} /></label>
          <label>
            Status
            <select value={status} onChange={(event) => writeParams({ status: event.target.value, section: "vault", q })}>
              <option value="active">Active</option>
              <option value="archived">Archived</option>
              <option value="all">All</option>
            </select>
          </label>
          {docs ? (
            docs.items.length === 0 ? <p>No approved documents have been filed here yet</p> : (
              <DataTable
                columns={[{ key: "title", label: "Title" }, { key: "category", label: "Category" }, { key: "date", label: "Date" }]}
                rows={docs.items.map((item) => ({
                  title: <Link to={`/vault/documents/${item.id}`} onClick={() => writeParams({ selected: item.id, section: "vault" })}>{item.title}</Link>,
                  category: labelFor(item.category),
                  date: item.documentDate ? formatDate(item.documentDate) : formatTimestamp(item.approvedAt),
                }))}
              />
            )
          ) : <p>Loading vault…</p>}
          {selected ? <p className="muted">Selected document: {docs?.items.find((item) => item.id === selected)?.title ?? "Untitled file"}</p> : null}
        </div>
      ) : null}
      <UploadDrawer open={uploadOpen} onClose={() => { setUploadOpen(false); void reload(); }} />
    </section>
  );
}
