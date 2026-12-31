import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api/client";

interface SearchHit {
  kind: string;
  id: string;
  label: string;
  sublabel?: string;
  retired?: boolean;
  href: string;
}

interface SearchResult {
  results?: SearchHit[];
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
  const [includeRetired, setIncludeRetired] = useState(false);
  const [result, setResult] = useState<SearchResult | null>(null);
  const [active, setActive] = useState(0);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) {
      setQ("");
      setResult(null);
      setIncludeRetired(false);
      setActive(0);
      return;
    }
    const handle = window.setTimeout(() => {
      const params = new URLSearchParams({ q });
      if (includeRetired) params.set("includeRetired", "true");
      api.get<SearchResult>(`/api/v1/search?${params}`).then(setResult).catch(() => setResult(null));
    }, 150);
    return () => window.clearTimeout(handle);
  }, [open, q, includeRetired]);

  const records = q.trim() ? result?.results ?? [] : [];
  const actions = (result?.actions ?? []).filter((action) => {
    if (!q.trim()) return true;
    return action.toLowerCase().includes(q.trim().toLowerCase()) || ["split", "merge", "payment", "charge", "expense"].some((word) => q.toLowerCase().includes(word) && action.toLowerCase().includes(word === "payment" ? "payment" : word === "charge" ? "charge" : word === "expense" ? "expense" : word));
  });
  const items = useMemo(
    () => [
      ...records.map((item) => ({ type: "record" as const, item })),
      ...actions.map((action) => ({ type: "action" as const, action })),
    ],
    [records, actions],
  );

  useEffect(() => { setActive(0); }, [q, includeRetired, open]);

  if (!open) {
    return null;
  }

  function go(href: string) {
    onClose();
    navigate(href);
  }

  function activate(index: number) {
    const entry = items[index];
    if (!entry) return;
    if (entry.type === "record") go(entry.item.href);
    else {
      onClose();
      onAction(entry.action);
    }
  }

  return (
    <>
      <div className="command-backdrop" onClick={onClose} />
      <div
        className="command"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((value) => Math.min(items.length - 1, value + 1));
          }
          if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((value) => Math.max(0, value - 1));
          }
          if (event.key === "Enter") {
            event.preventDefault();
            activate(active);
          }
        }}
      >
        <label>
          Search records
          <input autoFocus value={q} onChange={(event) => setQ(event.target.value)} />
        </label>
        <label className="row">
          <input type="checkbox" checked={includeRetired} onChange={(event) => setIncludeRetired(event.target.checked)} />
          Include retired spaces
        </label>
        <div className="stack">
          {records.map((item, index) => (
            <button
              key={`${item.kind}-${item.id}`}
              type="button"
              className={active === index ? "primary" : ""}
              onClick={() => go(item.href)}
            >
              {item.label}{item.retired || item.sublabel === "Retired" ? " · Retired" : ""}
            </button>
          ))}
          {actions.length ? <p className="muted">Actions</p> : null}
          {actions.map((action, index) => (
            <button
              key={action}
              type="button"
              className={active === records.length + index ? "primary" : ""}
              onClick={() => {
                onClose();
                onAction(action);
              }}
            >
              {action}
            </button>
          ))}
          {q && records.length === 0 ? <p className="muted">No matching records.</p> : null}
        </div>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </>
  );
}
