import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { canReviewTriage, canUpload, extractionLabel, reviewLabel } from "./labels";
import { UploadDrawer } from "./UploadDrawer";

export function VaultPage({ user }: { user: AuthUser }) {
  const [params, setParams] = useSearchParams();
  const defaultSection = user.role === "viewer" ? "vault" : "triage";
  const section = params.get("section") ?? defaultSection;
  const [uploadOpen, setUploadOpen] = useState(params.get("upload") === "1");
  const [triage, setTriage] = useState<Page<any> | null>(null);
  const [rejected, setRejected] = useState<Page<any> | null>(null);
  const [docs, setDocs] = useState<Page<any> | null>(null);
  const [q, setQ] = useState(params.get("q") ?? "");
  const [error, setError] = useState<string | null>(null);

  function setSection(next: string) {
    const copy = new URLSearchParams(params);
    copy.set("section", next);
    setParams(copy);
  }

  async function reload() {
    try {
      if (canReviewTriage(user.role)) {
        setTriage(await api.get("/api/v1/triage?reviewState=awaiting_review&limit=50"));
        setRejected(await api.get("/api/v1/triage?reviewState=rejected&limit=50"));
      }
      const query = new URLSearchParams({ limit: "50", status: params.get("status") ?? "active" });
      if (q) query.set("q", q);
      if (params.get("category")) query.set("category", params.get("category")!);
      setDocs(await api.get(`/api/v1/vault/documents?${query}`));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load documents");
    }
  }

  useEffect(() => { void reload(); }, [section, q, params.get("status"), params.get("category")]);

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
          <DataTable
            columns={[{ key: "file", label: "File" }, { key: "state", label: "Status" }, { key: "open", label: "Review" }]}
            rows={triage.items.map((item) => ({
              file: item.fileName ?? item.id,
              state: `${extractionLabel(item.extractionState)} · ${reviewLabel(item.reviewState)}`,
              open: <Link to={`/vault/triage/${item.id}`}>Review this file</Link>,
            }))}
          />
        ) : <p>Loading inbox…</p>
      ) : null}
      {section === "rejected" ? (
        rejected ? (
          <DataTable
            columns={[{ key: "file", label: "File" }, { key: "reason", label: "Reason" }, { key: "open", label: "Open" }]}
            rows={rejected.items.map((item) => ({
              file: item.fileName ?? item.id,
              reason: item.rejectionReason ?? "—",
              open: <Link to={`/vault/triage/${item.id}`}>Open rejected file</Link>,
            }))}
          />
        ) : <p>Loading rejected files…</p>
      ) : null}
      {section === "vault" ? (
        <div className="stack">
          <label>Search documents<input value={q} onChange={(event) => setQ(event.target.value)} /></label>
          <label>
            Status
            <select value={params.get("status") ?? "active"} onChange={(event) => {
              const copy = new URLSearchParams(params);
              copy.set("status", event.target.value);
              setParams(copy);
            }}>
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
                  title: <Link to={`/vault/documents/${item.id}`}>{item.title}</Link>,
                  category: item.category,
                  date: item.documentDate ?? item.approvedAt,
                }))}
              />
            )
          ) : <p>Loading vault…</p>}
        </div>
      ) : null}
      <UploadDrawer open={uploadOpen} onClose={() => { setUploadOpen(false); void reload(); }} />
    </section>
  );
}
