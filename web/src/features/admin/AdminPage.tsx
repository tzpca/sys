import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/Drawer";
import { canAdmin } from "../../format";

export function AdminPage({ user }: { user: AuthUser }) {
  if (user.role === "viewer" || user.role === "partner_portal" || user.role === "occupant_portal") {
    return <p role="alert">Access Denied</p>;
  }
  return canAdmin(user.role) ? <AdminOwner /> : <AuditOnly user={user} />;
}

function AuditOnly({ user }: { user: AuthUser }) {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    api.get<Page<any>>("/api/v1/audit?limit=100").then((page) => setItems(page.items));
  }, []);
  return (
    <section className="stack">
      <h1>Admin & Access</h1>
      <p className="muted">{user.role === "accountant_bookkeeper" ? "Financial and leasing audit" : "Scoped activity"}</p>
      <DataTable
        columns={[
          { key: "action", label: "Action" },
          { key: "actor", label: "Actor role" },
          { key: "target", label: "Target" },
          { key: "when", label: "When" },
        ]}
        rows={items.map((item) => ({
          action: item.action,
          actor: item.actorRole ?? "—",
          target: `${item.targetType} ${item.targetId ?? ""}`,
          when: item.occurredAt,
        }))}
      />
    </section>
  );
}

function AdminOwner() {
  const [users, setUsers] = useState<any[]>([]);
  const [entities, setEntities] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [params] = useSearchParams();
  useEffect(() => {
    if (params.get("new") === "1") {
      setOpen(true);
    }
  }, [params]);
  async function reload() {
    setUsers((await api.get<Page<any>>("/api/v1/admin/users?limit=100")).items);
    setEntities((await api.get<Page<any>>("/api/v1/entities?limit=100")).items);
    setAudit((await api.get<Page<any>>("/api/v1/audit?limit=100")).items);
  }
  useEffect(() => { reload().catch(() => undefined); }, []);
  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Admin & Access</h1>
        <button type="button" onClick={() => setOpen(true)}>New Holding Entity</button>
      </div>
      <h2>Users</h2>
      <DataTable
        columns={[{ key: "name", label: "Name" }, { key: "email", label: "Email" }, { key: "role", label: "Role" }]}
        rows={users.map((item) => ({ name: item.fullName, email: item.email, role: item.role }))}
      />
      <h2>Holding Entities</h2>
      <ul>{entities.map((entity) => <li key={entity.id}><Link to={`/entities/${entity.id}`}>{entity.legalName}</Link></li>)}</ul>
      <h2>Audit Log</h2>
      <DataTable
        columns={[
          { key: "action", label: "Action" },
          { key: "actor", label: "Actor role" },
          { key: "target", label: "Target" },
          { key: "when", label: "When" },
        ]}
        rows={audit.map((item) => ({
          action: item.action,
          actor: item.actorRole ?? "—",
          target: `${item.targetType} ${item.targetId ?? ""}`,
          when: item.occurredAt,
        }))}
      />
      <EntityDrawer open={open} onClose={() => { setOpen(false); reload(); }} />
    </section>
  );
}

function EntityDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [legalName, setLegalName] = useState("");
  const [review, setReview] = useState(false);
  return (
    <Drawer title="New Holding Entity" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Legal name<input value={legalName} onChange={(e) => setLegalName(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create holding entity {legalName}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.post("/api/v1/entities", { legalName, ownershipSplits: [] });
            onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}
