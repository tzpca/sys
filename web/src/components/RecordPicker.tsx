import { useEffect, useMemo, useState } from "react";
import { api, type Page } from "../api/client";
import { labelFor } from "../format";

export interface PickerRecord {
  id: string;
  label: string;
}

export function RecordPicker({
  label,
  targetType,
  value,
  onChange,
  holdingEntityId,
}: {
  label: string;
  targetType: string;
  value: string;
  onChange: (id: string, record?: PickerRecord) => void;
  holdingEntityId?: string;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<PickerRecord[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setQuery("");
    setItems([]);
    setOpen(false);
  }, [targetType]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void loadRecords(targetType, query, holdingEntityId).then(setItems).catch(() => setItems([]));
    }, 120);
    return () => window.clearTimeout(handle);
  }, [targetType, query, holdingEntityId]);

  const selected = items.find((item) => item.id === value);
  const filtered = useMemo(
    () => items.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())),
    [items, query],
  );

  return (
    <div className="stack record-picker">
      <label>
        {label}
        <input
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          value={open ? query : selected?.label ?? query}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
            if (event.key === "Enter" && filtered[0]) {
              event.preventDefault();
              onChange(filtered[0].id, filtered[0]);
              setQuery(filtered[0].label);
              setOpen(false);
            }
          }}
        />
      </label>
      {open ? (
        <ul className="picker-list" role="listbox">
          {filtered.slice(0, 12).map((item) => (
            <li key={item.id}>
              <button
                type="button"
                role="option"
                aria-selected={item.id === value}
                onClick={() => {
                  onChange(item.id, item);
                  setQuery(item.label);
                  setOpen(false);
                }}
              >
                {item.label}
              </button>
            </li>
          ))}
          {filtered.length === 0 ? <li className="muted">No matching records.</li> : null}
        </ul>
      ) : null}
    </div>
  );
}

async function loadRecords(targetType: string, query: string, holdingEntityId?: string): Promise<PickerRecord[]> {
  const entity = holdingEntityId ? `&holdingEntityId=${holdingEntityId}` : "";
  if (targetType === "holding_entity") {
    const page = await api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200");
    return page.items.map((item) => ({ id: item.id, label: item.legalName }));
  }
  if (targetType === "asset") {
    const page = await api.get<Page<{ id: string; name: string }>>(`/api/v1/assets?limit=200${entity}`);
    return page.items.map((item) => ({ id: item.id, label: item.name }));
  }
  if (targetType === "space") {
    const page = await api.get<Page<{ id: string; code: string; name: string }>>("/api/v1/spaces?limit=200");
    return page.items.map((item) => ({ id: item.id, label: `${item.code} ${item.name}` }));
  }
  if (targetType === "party") {
    const page = await api.get<Page<{ id: string; displayName: string }>>("/api/v1/parties?limit=200");
    return page.items.map((item) => ({ id: item.id, label: item.displayName }));
  }
  if (targetType === "agreement") {
    const page = await api.get<Page<{ id: string; code: string }>>("/api/v1/agreements?limit=200");
    return page.items.map((item) => ({ id: item.id, label: item.code }));
  }
  if (targetType === "vault_document") {
    const page = await api.get<Page<{ id: string; title: string; fileName?: string }>>("/api/v1/vault/documents?limit=200");
    return page.items.map((item) => ({ id: item.id, label: item.title || item.fileName || "Untitled file" }));
  }
  if (targetType === "work_order") {
    const page = await api.get<Page<{ id: string; number: string; title: string }>>("/api/v1/operations/work-orders?limit=200");
    return page.items.map((item) => ({ id: item.id, label: `${item.number} ${item.title}` }));
  }
  const search = await api.get<{ results?: Array<{ id: string; label: string; kind: string }> }>(
    `/api/v1/search?q=${encodeURIComponent(query || labelFor(targetType))}`,
  );
  return (search.results ?? [])
    .filter((item) => item.kind === targetType || (targetType === "coi" && item.kind === "coi"))
    .map((item) => ({ id: item.id, label: item.label }));
}
