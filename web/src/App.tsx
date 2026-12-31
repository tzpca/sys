import { useEffect, useMemo, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, getMe, type AuthUser } from "./api/client";
import { CommandBar } from "./components/CommandBar";
import { AdminPage } from "./features/admin/AdminPage";
import { AgreementDossier } from "./features/agreements/AgreementDossier";
import { AgreementsPage } from "./features/agreements/AgreementsPage";
import { AssetsPage } from "./features/assets/AssetsPage";
import { AssetDossier, EntityDossier, SpaceDossier } from "./features/assets/DossierPages";
import { AtlasPage } from "./features/atlas/AtlasPage";
import { AuthScreen } from "./features/auth/AuthScreen";
import { OverviewPage } from "./features/overview/OverviewPage";
import { PartiesPage } from "./features/parties/PartiesPage";
import { PartyDossier } from "./features/parties/PartyDossier";
import { LedgerPage } from "./features/ledger/LedgerPage";
import {
  AccountDossier,
  BankAccountDossier,
  ChargeDossier,
  ExpenseDossier,
  JournalEntryDossier,
  PaymentDossier,
  ReconciliationDossier,
} from "./features/ledger/LedgerDossiers";
import { VaultPage } from "./features/vault/VaultPage";
import { TriageReviewPage } from "./features/vault/TriageReviewPage";
import { VaultDossier } from "./features/vault/VaultDossier";
import { OperationsPage } from "./features/operations/OperationsPage";
import { WorkOrderDossier } from "./features/operations/WorkOrderDossier";
import { InspectionDossier } from "./features/operations/InspectionDossier";
import { CoiDossier, MaintenanceDossier } from "./features/operations/SimpleDossiers";
import { canAudit, roleLabel } from "./format";

const NAV = [
  ["/", "Overview"],
  ["/assets", "Assets"],
  ["/parties", "Parties"],
  ["/agreements", "Agreements"],
  ["/ledger", "Ledger"],
  ["/operations", "Operations"],
  ["/vault", "Inbox & Vault"],
  ["/admin", "Admin & Access"],
] as const;

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [ready, setReady] = useState(false);
  const [theme, setTheme] = useState(localStorage.getItem("sys-theme") ?? "light");
  const [searchOpen, setSearchOpen] = useState(false);
  const [railOpen, setRailOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("sys-theme", theme);
  }, [theme]);

  async function refreshBootstrapStatus() {
    const status = await api.get<{ needsBootstrap: boolean }>("/api/v1/auth/bootstrap-status");
    setNeedsBootstrap(status.needsBootstrap);
    return status.needsBootstrap;
  }

  useEffect(() => {
    refreshBootstrapStatus()
      .then(async (needs) => {
        if (!needs) {
          const me = await getMe();
          if (me) {
            setNeedsBootstrap(false);
            setUser(me);
          }
        }
      })
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((value) => !value);
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const crumbs = useMemo(() => {
    const path = location.pathname;
    if (path === "/") return "Overview";
    if (path.startsWith("/assets")) return "Assets";
    if (path.startsWith("/spaces")) return "Spaces";
    if (path.startsWith("/parties")) return "Parties";
    if (path.startsWith("/agreements")) return "Agreements";
    if (path.startsWith("/entities")) return "Holding Entity";
    if (path.startsWith("/ledger")) return "Ledger";
    if (path.startsWith("/operations")) return "Operations";
    if (path.startsWith("/vault")) return "Inbox & Vault";
    if (path.startsWith("/admin")) return "Admin & Access";
    return "Project Sys";
  }, [location.pathname]);

  if (!ready) {
    return <p>Loading…</p>;
  }
  if (!user) {
    return (
      <AuthScreen
        needsBootstrap={needsBootstrap}
        onSignedIn={(next) => {
          setNeedsBootstrap(false);
          setUser(next);
        }}
      />
    );
  }

  const showAdmin = canAudit(user.role);

  return (
    <div className="shell">
      <nav className={`rail${railOpen ? " open" : ""}`} aria-label="Primary">
        <strong>Project Sys</strong>
        {NAV.filter(([to]) => to !== "/admin" || showAdmin).map(([to, label]) => (
          <Link key={to} to={to} className={location.pathname === to ? "active" : ""} onClick={() => setRailOpen(false)}>
            {label}
          </Link>
        ))}
      </nav>
      <div className="main">
        <header className="topbar">
          <div className="row">
            <button className="menu-btn" type="button" onClick={() => setRailOpen((value) => !value)}>Menu</button>
            <span className="muted">{crumbs}</span>
          </div>
          <div className="row">
            <button type="button" onClick={() => setSearchOpen(true)}>Search</button>
            <button type="button" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>
              {theme === "light" ? "Dark" : "Light"} theme
            </button>
            <span className="user-chip">{user.fullName} · {roleLabel(user.role)}</span>
            <button type="button" onClick={async () => {
              await api.post("/api/v1/auth/logout");
              setUser(null);
              try {
                await refreshBootstrapStatus();
              } catch {
                setNeedsBootstrap(false);
              }
              navigate("/");
            }}>Sign out</button>
          </div>
        </header>
        <div className="content">
          <Routes>
            <Route path="/" element={<OverviewPage />} />
            <Route path="/assets" element={<AssetsPage user={user} />} />
            <Route path="/assets/atlas" element={<AtlasPage user={user} />} />
            <Route path="/assets/:id" element={<KeyedAssetDossier user={user} />} />
            <Route path="/spaces/:id" element={<KeyedSpaceDossier user={user} />} />
            <Route path="/entities/:id" element={<KeyedEntityDossier user={user} />} />
            <Route path="/parties" element={<PartiesPage user={user} />} />
            <Route path="/parties/:id" element={<KeyedPartyDossier user={user} />} />
            <Route path="/agreements" element={<AgreementsPage user={user} />} />
            <Route path="/agreements/:id" element={<KeyedAgreementDossier user={user} />} />
            <Route path="/ledger" element={<LedgerPage user={user} />} />
            <Route path="/ledger/entries/:id" element={<KeyedJournal user={user} />} />
            <Route path="/ledger/payments/:id" element={<KeyedPayment user={user} />} />
            <Route path="/ledger/charges/:id" element={<KeyedCharge user={user} />} />
            <Route path="/ledger/expenses/:id" element={<KeyedExpense user={user} />} />
            <Route path="/ledger/accounts/:id" element={<KeyedAccount user={user} />} />
            <Route path="/ledger/bank-accounts/:id" element={<KeyedBank user={user} />} />
            <Route path="/ledger/reconciliations/:id" element={<KeyedRecon user={user} />} />
            <Route path="/operations" element={<OperationsPage user={user} />} />
            <Route path="/operations/work-orders/:id" element={<WorkOrderDossier user={user} />} />
            <Route path="/operations/inspections/:id" element={<InspectionDossier user={user} />} />
            <Route path="/operations/maintenance/:id" element={<MaintenanceDossier user={user} />} />
            <Route path="/operations/coi/:id" element={<CoiDossier user={user} />} />
            <Route path="/vault" element={<VaultPage user={user} />} />
            <Route path="/vault/triage/:id" element={<TriageReviewPage user={user} />} />
            <Route path="/vault/documents/:id" element={<VaultDossier user={user} />} />
            <Route path="/admin" element={<AdminPage user={user} />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </div>
      <CommandBar
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onAction={(action) => {
          if (action === "New Agreement") navigate("/agreements?new=1");
          else if (action === "New Asset") navigate("/assets?new=asset");
          else if (action === "New Space") navigate("/assets?new=space");
          else if (action === "New Party") navigate("/parties?new=1");
          else if (action === "New Holding Entity") navigate("/admin?new=1");
          else if (action === "Log Payment" || action === "Post Charge" || action === "Record Expense") navigate("/ledger");
          else if (action === "Split space" || action === "Merge spaces") navigate("/assets?view=hierarchy");
          else if (action === "Upload document") navigate("/vault?section=triage&upload=1");
          else if (action === "Create work order") navigate("/operations?section=work-orders&new=work-order");
          else if (action === "Schedule inspection") navigate("/operations?section=inspections&new=inspection");
          else if (action === "Add insurance certificate") navigate("/operations?section=insurance&new=coi");
        }}
      />
    </div>
  );
}

function KeyedAssetDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <AssetDossier key={id} user={user} />;
}
function KeyedSpaceDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <SpaceDossier key={id} user={user} />;
}
function KeyedEntityDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <EntityDossier key={id} user={user} />;
}
function KeyedPartyDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <PartyDossier key={id} user={user} />;
}
function KeyedAgreementDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <AgreementDossier key={id} user={user} />;
}
function KeyedJournal({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <JournalEntryDossier key={id} user={user} />;
}
function KeyedPayment({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <PaymentDossier key={id} user={user} />;
}
function KeyedCharge({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <ChargeDossier key={id} user={user} />;
}
function KeyedExpense({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <ExpenseDossier key={id} user={user} />;
}
function KeyedAccount({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <AccountDossier key={id} user={user} />;
}
function KeyedBank({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <BankAccountDossier key={id} user={user} />;
}
function KeyedRecon({ user }: { user: AuthUser }) {
  const { id } = useParams();
  return <ReconciliationDossier key={id} user={user} />;
}
