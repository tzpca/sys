import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/Drawer";
import { canMutate } from "../../format";

interface Party {
  id: string;
  displayName: string;
  kind: string;
  email: string | null;
  roles: Array<{ role: string }>;
}

const ROLE_FILTERS = [
  ["", "All"],
  ["occupant", "Occupant"],
  ["owner_partner", "Owner/Partner"],
  ["vendor", "Vendor"],
  ["guarantor", "Guarantor"],
  ["contact", "Contact"],
] as const;

export function PartiesPage({ user }: { user: AuthUser }) {
  const [role, setRole] = useState("");
  const [parties, setParties] = useState<Party[]>([]);
  const [open, setOpen] = useState(false);
  const mutate = canMutate(user.role);
  const [params] = useSearchParams();
  useEffect(() => {
    if (params.get("new") === "1" && mutate) {
      setOpen(true);
    }
  }, [params, mutate]);

  async function reload() {
    const query = role ? `?role=${role}&limit=200` : "?limit=200";
    const page = await api.get<Page<Party>>(`/api/v1/parties${query}`);
    setParties(page.items);
  }

  useEffect(() => {
    reload().catch(() => undefined);
  }, [role]);

  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Parties</h1>
        {mutate ? <button type="button" onClick={() => setOpen(true)}>New Party</button> : null}
      </div>
      <div className="row">
        {ROLE_FILTERS.map(([value, label]) => (
          <button key={label} type="button" onClick={() => setRole(value)}>{label}</button>
        ))}
      </div>
      {parties.length === 0 ? <p className="muted">No parties match this filter.</p> : (
      <DataTable
        columns={[
          { key: "name", label: "Party" },
          { key: "kind", label: "Kind" },
          { key: "roles", label: "Roles" },
        ]}
        rows={parties.map((party) => ({
          name: <Link to={`/parties/${party.id}`}>{party.displayName}</Link>,
          kind: party.kind,
          roles: party.roles.map((item) => item.role.replaceAll("_", " ")).join(", ") || "—",
        }))}
      />
      )}
      <PartyDrawer open={open} onClose={() => setOpen(false)} onSaved={reload} />
    </section>
  );
}

function PartyDrawer({ open, onClose, onSaved }: { open: boolean; onClose: () => void; onSaved: () => void }) {
  const navigate = useNavigate();
  const [kind, setKind] = useState("organization");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("occupant");
  const [holdingEntityId, setHoldingEntityId] = useState("");
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  useEffect(() => {
    if (!open) return;
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200").then((page) => setEntities(page.items));
  }, [open]);
  const [hint, setHint] = useState("");
  const [review, setReview] = useState(false);

  useEffect(() => {
    if (!displayName && !email) {
      setHint("");
      return;
    }
    const params = new URLSearchParams();
    if (displayName) params.set("displayName", displayName);
    if (email) params.set("email", email);
    api.get<{ items: Party[] }>(`/api/v1/parties/duplicates?${params}`).then((data) => {
      setHint(data.items.length ? `Possible duplicate: ${data.items.map((item) => item.displayName).join(", ")}` : "");
    });
  }, [displayName, email]);

  return (
    <Drawer title="New Party" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Kind
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="person">person</option>
              <option value="organization">organization</option>
            </select>
          </label>
          <label>Display name<input value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Holding Entity
            <select value={holdingEntityId} onChange={(e) => setHoldingEntityId(e.target.value)}>
              <option value="">Select</option>
              {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
            </select>
          </label>
          <label>Role
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {["occupant", "guarantor", "vendor", "owner_partner", "contact"].map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          {hint ? <p role="status">{hint}</p> : null}
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create party {displayName}?</p>
          <button className="primary" type="button" onClick={async () => {
            const created = await api.post<{ id: string }>("/api/v1/parties", {
              kind, displayName, email: email || null, roles: [{ role, holdingEntityId }],
            });
            onSaved(); onClose(); setReview(false);
            navigate(`/parties/${created.id}`);
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}
