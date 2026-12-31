import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { Drawer } from "../../components/Drawer";
import { canAdmin, formatTimestamp, labelFor } from "../../format";

const ROLES = ["owner_admin", "operator_manager", "accountant_bookkeeper", "viewer", "partner_portal", "occupant_portal"];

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
      <AuditTable items={items} />
    </section>
  );
}

function AuditTable({ items }: { items: any[] }) {
  return (
    <DataTable
      columns={[
        { key: "action", label: "Action" },
        { key: "actor", label: "Actor role" },
        { key: "target", label: "Target" },
        { key: "when", label: "When" },
      ]}
      rows={items.map((item) => ({
        action: item.action,
        actor: labelFor(item.actorRole ?? ""),
        target: labelFor(item.targetType ?? ""),
        when: formatTimestamp(item.occurredAt),
      }))}
    />
  );
}

function AdminOwner() {
  const [users, setUsers] = useState<any[]>([]);
  const [entities, setEntities] = useState<any[]>([]);
  const [portfolios, setPortfolios] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [entityOpen, setEntityOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const [portfolioOpen, setPortfolioOpen] = useState(false);
  const [scopeUser, setScopeUser] = useState<any>(null);
  const [editUser, setEditUser] = useState<any>(null);
  const [params] = useSearchParams();
  useEffect(() => {
    if (params.get("new") === "1") setEntityOpen(true);
  }, [params]);
  async function reload() {
    setUsers((await api.get<Page<any>>("/api/v1/admin/users?limit=100")).items);
    setEntities((await api.get<Page<any>>("/api/v1/entities?limit=100")).items);
    setPortfolios((await api.get<Page<any>>("/api/v1/portfolios?limit=100")).items);
    setAudit((await api.get<Page<any>>("/api/v1/audit?limit=100")).items);
  }
  useEffect(() => { reload().catch(() => undefined); }, []);
  return (
    <section className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Admin & Access</h1>
        <div className="row">
          <button type="button" onClick={() => setUserOpen(true)}>New User</button>
          <button type="button" onClick={() => setPortfolioOpen(true)}>New Portfolio</button>
          <button type="button" onClick={() => setEntityOpen(true)}>New Holding Entity</button>
        </div>
      </div>
      <h2>Users</h2>
      <DataTable
        columns={[
          { key: "name", label: "Name" },
          { key: "email", label: "Email" },
          { key: "role", label: "Role" },
          { key: "scopes", label: "Scopes" },
        ]}
        rows={users.map((item) => ({
          name: item.fullName,
          email: item.email,
          role: labelFor(item.role),
          scopes: (
            <span className="row">
              {(item.scopes?.directHoldingEntityIds?.length ?? 0)} direct / {(item.scopes?.holdingEntityIds?.length ?? 0)} effective
              <button type="button" onClick={() => setEditUser(item)}>Edit user</button>
              <button type="button" onClick={() => setScopeUser(item)}>Edit scopes</button>
            </span>
          ),
        }))}
      />
      <h2>Portfolios</h2>
      <ul>{portfolios.map((item) => <li key={item.id}>{item.name}</li>)}</ul>
      <h2>Holding Entities</h2>
      <ul>{entities.map((entity) => <li key={entity.id}><Link to={`/entities/${entity.id}`}>{entity.legalName}</Link></li>)}</ul>
      <h2>Audit Log</h2>
      <AuditTable items={audit} />
      <EntityDrawer open={entityOpen} portfolios={portfolios} onClose={() => { setEntityOpen(false); reload(); }} />
      <UserDrawer open={userOpen} onClose={() => { setUserOpen(false); reload(); }} />
      <PortfolioDrawer open={portfolioOpen} onClose={() => { setPortfolioOpen(false); reload(); }} />
      <ScopeDrawer user={scopeUser} entities={entities} portfolios={portfolios} onClose={() => { setScopeUser(null); reload(); }} />
      <UserEditDrawer user={editUser} onClose={() => { setEditUser(null); reload(); }} />
    </section>
  );
}

function EntityDrawer({ open, portfolios, onClose }: { open: boolean; portfolios: any[]; onClose: () => void }) {
  const navigate = useNavigate();
  const [legalName, setLegalName] = useState("");
  const [portfolioId, setPortfolioId] = useState("");
  const [partyName, setPartyName] = useState("");
  const [percentBps, setPercentBps] = useState("10000");
  const [review, setReview] = useState(false);
  return (
    <Drawer title="New Holding Entity" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Legal name<input value={legalName} onChange={(e) => setLegalName(e.target.value)} /></label>
          <label>Portfolio
            <select value={portfolioId} onChange={(e) => setPortfolioId(e.target.value)}>
              <option value="">None</option>
              {portfolios.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>Owner party name<input value={partyName} onChange={(e) => setPartyName(e.target.value)} /></label>
          <label>Ownership percent (bps)<input value={percentBps} onChange={(e) => setPercentBps(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create holding entity {legalName}?</p>
          <button className="primary" type="button" onClick={async () => {
            const created = await api.post<{ id: string }>("/api/v1/entities", {
              legalName,
              portfolioId: portfolioId || null,
              ownershipSplits: partyName ? [{ partyName, percentBps: Number(percentBps) }] : [],
            });
            onClose();
            navigate(`/entities/${created.id}`);
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

function UserDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState("viewer");
  const [review, setReview] = useState(false);
  return (
    <Drawer title="New User" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Full name<input value={fullName} onChange={(e) => setFullName(e.target.value)} /></label>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <label>Role
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((item) => <option key={item} value={item}>{labelFor(item)}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create user {email} as {role}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.post("/api/v1/admin/users", { fullName, email, password, role });
            onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

function PortfolioDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [review, setReview] = useState(false);
  return (
    <Drawer title="New Portfolio" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create portfolio {name}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.post("/api/v1/portfolios", { name });
            onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

function UserEditDrawer({ user, onClose }: { user: any; onClose: () => void }) {
  const [role, setRole] = useState(user?.role ?? "viewer");
  const [password, setPassword] = useState("");
  const [review, setReview] = useState(false);
  useEffect(() => { setRole(user?.role ?? "viewer"); setPassword(""); setReview(false); }, [user]);
  if (!user) return null;
  return (
    <Drawer title={`Edit ${user.fullName}`} open={Boolean(user)} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>Role
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {ROLES.map((item) => <option key={item} value={item}>{labelFor(item)}</option>)}
            </select>
          </label>
          <label>New password (optional)<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Update role to {labelFor(role)}{password ? " and change password" : ""}?</p>
          <button className="primary" type="button" onClick={async () => {
            await api.patch(`/api/v1/admin/users/${user.id}`, { role, ...(password ? { password } : {}) });
            onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

function ScopeDrawer({
  user, entities, portfolios, onClose,
}: { user: any; entities: any[]; portfolios: any[]; onClose: () => void }) {
  const [entityIds, setEntityIds] = useState<string[]>([]);
  const [portfolioIds, setPortfolioIds] = useState<string[]>([]);
  useEffect(() => {
    setEntityIds(user?.scopes?.directHoldingEntityIds ?? []);
    setPortfolioIds(user?.scopes?.portfolioIds ?? []);
  }, [user]);
  if (!user) return null;
  return (
    <Drawer title={`Scopes for ${user.fullName}`} open={Boolean(user)} onClose={onClose}>
      <div className="stack">
        {entities.map((entity) => (
          <label key={entity.id}>
            <input
              type="checkbox"
              checked={entityIds.includes(entity.id)}
              onChange={(e) => setEntityIds((current) => e.target.checked ? [...current, entity.id] : current.filter((id) => id !== entity.id))}
            />
            {entity.legalName}
          </label>
        ))}
        {portfolios.map((portfolio) => (
          <label key={portfolio.id}>
            <input
              type="checkbox"
              checked={portfolioIds.includes(portfolio.id)}
              onChange={(e) => setPortfolioIds((current) => e.target.checked ? [...current, portfolio.id] : current.filter((id) => id !== portfolio.id))}
            />
            Portfolio: {portfolio.name}
          </label>
        ))}
        <button className="primary" type="button" onClick={async () => {
          await api.put(`/api/v1/admin/users/${user.id}/scopes`, { holdingEntityIds: entityIds, portfolioIds });
          onClose();
        }}>Save</button>
      </div>
    </Drawer>
  );
}
