import { Link } from "react-router-dom";
import { canUpload } from "./labels";
import { labelFor } from "../../format";

export function DocumentsPanel({
  documents,
  pendingTriageCount,
  pendingLabel,
  role,
  onUpload,
  historicalDocuments,
}: {
  documents?: Array<{ id: string; title: string; category?: string; historicalLabel?: string }>;
  pendingTriageCount?: number;
  pendingLabel?: string;
  role: string;
  onUpload?: () => void;
  historicalDocuments?: Array<{ id: string; title: string; historicalLabel?: string }>;
}) {
  const items = documents ?? [];
  return (
    <div className="stack">
      {pendingTriageCount ? (
        <p>
          <Link to="/vault?section=triage">
            {pendingTriageCount === 1
              ? `1 uploaded file for this ${pendingLabel ?? "record"} is waiting for review in the Triage Inbox`
              : `${pendingTriageCount} uploaded files for this ${pendingLabel ?? "record"} are waiting for review in the Triage Inbox`}
          </Link>
        </p>
      ) : null}
      {items.length === 0 ? <p>No approved documents have been filed here yet</p> : (
        <ul>
          {items.map((doc) => (
            <li key={doc.id}>
              <Link to={`/vault/documents/${doc.id}`}>{doc.title}</Link>
              {doc.category ? ` · ${labelFor(doc.category)}` : ""}
            </li>
          ))}
        </ul>
      )}
      {historicalDocuments?.length ? (
        <div>
          <h3>From previous Spaces</h3>
          <ul>
            {historicalDocuments.map((doc) => (
              <li key={`${doc.id}-${doc.historicalLabel}`}>
                <Link to={`/vault/documents/${doc.id}`}>{doc.title}</Link>
                {doc.historicalLabel ? ` · ${doc.historicalLabel}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {canUpload(role) && onUpload ? <button type="button" onClick={onUpload}>Upload document</button> : null}
    </div>
  );
}
