import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";

interface SearchResult {
  assets: Array<{ id: string; name: string; href: string }>;
  spaces: Array<{ id: string; code: string; name: string; href: string }>;
  parties: Array<{ id: string; displayName: string; href: string }>;
  agreements: Array<{ id: string; code: string; href: string }>;
  payments?: Array<{ id: string; reference: string | null; href: string }>;
  journalEntries?: Array<{ id: string; entryNumber: string; href: string }>;
  documents?: Array<{ id: string; title: string; href: string }>;
  workOrders?: Array<{ id: string; number: string; title: string; href: string }>;
  cois?: Array<{ id: string; policyNumber: string; href: string }>;
  actions: string[];
}

export function CommandBar({
  open,
  onClose,
  onAction,
}: {
  open: boolean;
  onClose: () => void;
  onAction: (action: string) => void;
}) {
  const [q, setQ] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) {
      setQ("");
      setResult(null);
      return;
    }
    const handle = window.setTimeout(() => {
      api.get<SearchResult>(`/api/v1/search?q=${encodeURIComponent(q)}`).then(setResult).catch(() => setResult(null));
    }, 150);
    return () => window.clearTimeout(handle);
  }, [open, q]);

  if (!open) {
    return null;
  }

  function go(href: string) {
    onClose();
    navigate(href);
  }

  const matchCount =
    (result?.assets.length ?? 0) +
    (result?.spaces.length ?? 0) +
    (result?.parties.length ?? 0) +
    (result?.agreements.length ?? 0) +
    (result?.payments?.length ?? 0) +
    (result?.journalEntries?.length ?? 0) +
    (result?.documents?.length ?? 0) +
    (result?.workOrders?.length ?? 0) +
    (result?.cois?.length ?? 0);

  return (
    <>
      <div className="command-backdrop" onClick={onClose} />
      <div className="command" role="dialog" aria-modal="true" aria-label="Search">
        <label>
          Search records
          <input autoFocus value={q} onChange={(event) => setQ(event.target.value)} />
        </label>
        <div className="stack">
          {result?.actions.map((action) => (
            <button
              key={action}
              type="button"
              onClick={() => {
                onClose();
                onAction(action);
              }}
            >
              {action}
            </button>
          ))}
          {result?.assets.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Asset: {item.name}
            </button>
          ))}
          {result?.spaces.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Space: {item.code} {item.name}
            </button>
          ))}
          {result?.parties.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Party: {item.displayName}
            </button>
          ))}
          {result?.agreements.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Agreement: {item.code}
            </button>
          ))}
          {result?.payments?.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Payment: {item.reference ?? item.id}
            </button>
          ))}
          {result?.journalEntries?.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Journal: {item.entryNumber}
            </button>
          ))}
          {result?.documents?.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Document: {item.title}
            </button>
          ))}
          {result?.workOrders?.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Work order: {item.number} {item.title}
            </button>
          ))}
          {result?.cois?.map((item) => (
            <button key={item.id} type="button" onClick={() => go(item.href)}>
              Insurance: {item.policyNumber}
            </button>
          ))}
          {q && matchCount === 0 ? <p className="muted">No matching records.</p> : null}
        </div>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </>
  );
}
