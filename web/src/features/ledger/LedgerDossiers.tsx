import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { formatDate, formatMoney, labelFor, localToday } from "../../format";
import { DocumentsPanel } from "../vault/DocumentsPanel";
import { canFullPost, canLogPayments, canManageCoa, canReconcile, canRecordExpenses, canRefundCredits, canReopen } from "./permissions";
import {
  AdjustEntryDrawer, AllocatePaymentDrawer, CreateBankEntryDrawer, CreateReconciliationDrawer, CreditDrawer, CsvImportDrawer,
  DeactivateAccountDrawer, ManualMatchDrawer, MatchSuggestionDrawer, PayBillDrawer, ReasonActionDrawer, RenameAccountDrawer, ReverseEntryDrawer,
} from "./LedgerWorkflows";

function useActivity(targetType: string, id: string | undefined) {
  const [items, setItems] = useState<any[]>([]);
  useEffect(() => {
    if (!id) return;
    api.get<{ items: any[] }>(`/api/v1/activity?targetType=${targetType}&targetId=${id}`).then((feed) => setItems(feed.items)).catch(() => setItems([]));
  }, [targetType, id]);
  return items;
}

export function JournalEntryDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Lines");
  const [reverseOpen, setReverseOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const activity = useActivity("journal_entry", id);
  useEffect(() => { if (id) api.get(`/api/v1/ledger/entries/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: data.entryNumber }]} />
      <DossierHeader title={data.entryNumber} status={data.sourceType} kpis={[
        { label: "Date", value: formatDate(data.postingDate) },
        { label: "Currency", value: data.currency },
        { label: "Reference", value: data.reference ?? "—" },
      ]} actions={canFullPost(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setReverseOpen(true)}>Reverse</button>
          <button type="button" onClick={() => setAdjustOpen(true)}>Adjust</button>
        </ActionsMenu>
      ) : null} />
      <div className="tabs">
        {["Lines", "Links", "Documents", "Activity"].map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Lines" ? (
        <ul>{data.lines?.map((line: any) => (
          <li key={line.id}>{line.accountCode} {line.accountName}: debit {formatMoney(line.debitCents, data.currency)} / credit {formatMoney(line.creditCents, data.currency)}</li>
        ))}</ul>
      ) : null}
      {tab === "Links" ? (
        <div className="stack">
          {data.agreementId ? <Link to={`/agreements/${data.agreementId}`}>Agreement</Link> : null}
          {data.partyId ? <Link to={`/parties/${data.partyId}`}>Party</Link> : null}
          {data.spaceId ? <Link to={`/spaces/${data.spaceId}`}>Space</Link> : null}
          {data.assetId ? <Link to={`/assets/${data.assetId}`}>Asset</Link> : null}
        </div>
      ) : null}
      {tab === "Documents" ? <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="journal entry" role={user.role} /> : null}
      {tab === "Activity" ? <ActivityFeed items={activity} /> : null}
      <ReverseEntryDrawer
        open={reverseOpen}
        defaultDate={data.postingDate}
        onClose={() => setReverseOpen(false)}
        onConfirm={async (reason, postingDate) => {
          const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/entries/${data.id}/reverse`, { reason, postingDate });
          navigate(`/ledger/entries/${created.id}`);
        }}
      />
      <AdjustEntryDrawer
        open={adjustOpen}
        entryId={data.id}
        entityId={data.holdingEntityId}
        onClose={() => setAdjustOpen(false)}
        onSaved={(entryId) => navigate(`/ledger/entries/${entryId}`)}
      />
    </section>
  );
}

export function PaymentDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [allocateOpen, setAllocateOpen] = useState(false);
  const [refundOpen, setRefundOpen] = useState(false);
  const activity = useActivity("payment", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/ledger/payments/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  const showActions = canFullPost(user.role) || canLogPayments(user.role) || canRefundCredits(user.role);
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Payment" }]} />
      <DossierHeader title={data.reference ? `Payment · ${data.reference}` : `Payment · ${formatDate(data.paymentDate)} · ${formatMoney(data.amountCents, data.currency)}`} status={data.method} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Unallocated", value: formatMoney(data.unallocatedCents, data.currency) },
        { label: "Reference", value: data.reference ?? "—" },
      ]} actions={showActions ? (
        <ActionsMenu>
          {canLogPayments(user.role) && data.unallocatedCents > 0 ? <button type="button" onClick={() => setAllocateOpen(true)}>Allocate</button> : null}
          {canRefundCredits(user.role) ? <button type="button" onClick={() => setRefundOpen(true)}>Refund</button> : null}
          {canFullPost(user.role) && data.journalEntryId ? <button type="button" onClick={() => setReverseOpen(true)}>Reverse</button> : null}
        </ActionsMenu>
      ) : null} />
      <p><Link to={`/agreements/${data.agreementId}`}>{data.agreementCode ?? "Agreement"}</Link> · <Link to={`/parties/${data.partyId}`}>{data.partyName ?? "Party"}</Link></p>
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>{data.entryNumber ?? "Journal entry"}</Link> : null}
      <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="payment" role={user.role} />
      <ActivityFeed items={activity} />
      <AllocatePaymentDrawer open={allocateOpen} paymentId={data.id} agreementId={data.agreementId} onClose={() => setAllocateOpen(false)} onSaved={reload} />
      <CreditDrawer open={refundOpen} agreementId={data.agreementId} mode="refund" onClose={() => setRefundOpen(false)} onSaved={reload} />
      <ReverseEntryDrawer
        open={reverseOpen}
        defaultDate={data.paymentDate}
        onClose={() => setReverseOpen(false)}
        onConfirm={async (reason, postingDate) => {
          const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/entries/${data.journalEntryId}/reverse`, { reason, postingDate });
          navigate(`/ledger/entries/${created.id}`);
        }}
      />
    </section>
  );
}

export function ChargeDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [reverseOpen, setReverseOpen] = useState(false);
  const activity = useActivity("charge", id);
  useEffect(() => { if (id) api.get(`/api/v1/ledger/charges/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Charge" }]} />
      <DossierHeader title={`${labelFor(data.chargeType)} · ${formatDate(data.dueDate)}`} status={data.status} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Open", value: formatMoney(data.openCents, data.currency) },
        { label: "Due", value: formatDate(data.dueDate) },
      ]} actions={canFullPost(user.role) ? (
        <ActionsMenu>
          {data.journalEntryId ? <button type="button" onClick={() => setReverseOpen(true)}>Reverse</button> : null}
        </ActionsMenu>
      ) : null} />
      <p><Link to={`/agreements/${data.agreementId}`}>{data.agreementCode ?? "Agreement"}</Link></p>
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>{data.entryNumber ?? "Journal entry"}</Link> : null}
      <ActivityFeed items={activity} />
      <ReverseEntryDrawer
        open={reverseOpen}
        defaultDate={data.dueDate}
        onClose={() => setReverseOpen(false)}
        onConfirm={async (reason, postingDate) => {
          const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/entries/${data.journalEntryId}/reverse`, { reason, postingDate });
          navigate(`/ledger/entries/${created.id}`);
        }}
      />
    </section>
  );
}

export function ExpenseDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [reverseOpen, setReverseOpen] = useState(false);
  const activity = useActivity("expense", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/ledger/expenses/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  const showActions = canRecordExpenses(user.role) || canFullPost(user.role);
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Expense" }]} />
      <DossierHeader title="Expense" status={data.paymentStatus} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Open", value: formatMoney(data.openCents, data.currency) },
        { label: "Date", value: formatDate(data.expenseDate) },
      ]} actions={showActions ? (
        <ActionsMenu>
          {canRecordExpenses(user.role) && data.openCents > 0 ? <button type="button" onClick={() => setPayOpen(true)}>Pay bill</button> : null}
          {canFullPost(user.role) && data.journalEntryId ? <button type="button" onClick={() => setReverseOpen(true)}>Reverse</button> : null}
        </ActionsMenu>
      ) : null} />
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>{data.entryNumber ?? "Journal entry"}</Link> : null}
      <DocumentsPanel documents={data.documents} pendingTriageCount={data.pendingTriageCount} pendingLabel="expense" role={user.role} />
      <ActivityFeed items={activity} />
      <PayBillDrawer open={payOpen} expense={data} onClose={() => setPayOpen(false)} onSaved={reload} />
      <ReverseEntryDrawer
        open={reverseOpen}
        defaultDate={data.expenseDate}
        onClose={() => setReverseOpen(false)}
        onConfirm={async (reason, postingDate) => {
          const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/entries/${data.journalEntryId}/reverse`, { reason, postingDate });
          navigate(`/ledger/entries/${created.id}`);
        }}
      />
    </section>
  );
}

export function AccountDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [entries, setEntries] = useState<any[]>([]);
  const [renameOpen, setRenameOpen] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const activity = useActivity("ledger_account", id);
  async function reload() {
    if (!id) return;
    const account = await api.get<any>(`/api/v1/ledger/accounts/${id}`);
    setData(account);
    const from = "2000-01-01";
    const to = localToday();
    const gl = await api.get<{ items: any[] }>(`/api/v1/ledger/reports/general-ledger?accountId=${id}&from=${from}&to=${to}`).catch(() => ({ items: [] }));
    setEntries(gl.items ?? []);
  }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: data.code }]} />
      <DossierHeader title={`${data.code} ${data.name}`} status={data.isActive ? "active" : "inactive"} kpis={[
        { label: "Type", value: labelFor(data.type) },
        { label: "Classification", value: labelFor(data.classification) },
        { label: "System key", value: data.systemKey ?? "—" },
      ]} actions={canManageCoa(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setRenameOpen(true)}>Rename</button>
          {!data.systemKey && data.isActive ? (
            <button type="button" onClick={() => setDeactivateOpen(true)}>Deactivate</button>
          ) : null}
        </ActionsMenu>
      ) : null} />
      <h2>Journal entries</h2>
      <ul>{entries.map((item) => (
        <li key={`${item.entryId}-${item.postingDate}-${item.debitCents}-${item.creditCents}`}>
          <Link to={`/ledger/entries/${item.entryId}`}>{item.entryNumber ?? "Journal entry"} · {formatDate(item.postingDate)}</Link> debit {formatMoney(item.debitCents, data.currency)} / credit {formatMoney(item.creditCents, data.currency)}
        </li>
      ))}</ul>
      <ActivityFeed items={activity} />
      <RenameAccountDrawer open={renameOpen} accountId={data.id} currentName={data.name} onClose={() => setRenameOpen(false)} onSaved={reload} />
      <DeactivateAccountDrawer
        open={deactivateOpen}
        accountId={data.id}
        accountLabel={`${data.code} ${data.name}`}
        onClose={() => setDeactivateOpen(false)}
        onSaved={reload}
      />
    </section>
  );
}

export function BankAccountDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [lines, setLines] = useState<any[]>([]);
  const [matchLine, setMatchLine] = useState("");
  const [manualLine, setManualLine] = useState("");
  const [createLine, setCreateLine] = useState("");
  const [csvOpen, setCsvOpen] = useState(false);
  const [reconOpen, setReconOpen] = useState(false);
  const activity = useActivity("bank_account", id);
  async function reload() {
    if (!id) return;
    setData(await api.get(`/api/v1/ledger/bank-accounts/${id}`));
    setLines((await api.get<{ items: any[] }>(`/api/v1/ledger/bank-accounts/${id}/statement-lines?limit=200`)).items);
  }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: data.name }]} />
      <DossierHeader title={data.name} status="active" kpis={[
        { label: "Currency", value: data.currency },
        { label: "Last 4", value: data.last4 ?? "—" },
        { label: "Lines", value: String(lines.length) },
      ]} actions={canReconcile(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setCsvOpen(true)}>Import CSV</button>
          <button type="button" onClick={() => setReconOpen(true)}>Start reconciliation</button>
        </ActionsMenu>
      ) : null} />
      <ul>{lines.map((line) => (
        <li key={line.id}>
          {formatDate(line.postedDate)} {line.description} {formatMoney(line.amountCents, line.currency)} ({labelFor(line.status)})
          {canReconcile(user.role) && line.status === "unmatched" ? (
            <span className="row">
              <button type="button" onClick={() => setMatchLine(line.id)}>Suggestions</button>
              <button type="button" onClick={() => setManualLine(line.id)}>Manual match</button>
              <button type="button" onClick={() => setCreateLine(line.id)}>Create entry</button>
            </span>
          ) : null}
        </li>
      ))}</ul>
      <ActivityFeed items={activity} />
      <CsvImportDrawer open={csvOpen} bankAccountId={data.id} onClose={() => setCsvOpen(false)} onSaved={reload} />
      <CreateReconciliationDrawer open={reconOpen} banks={[data]} onClose={() => setReconOpen(false)} onSaved={(reconId) => navigate(`/ledger/reconciliations/${reconId}`)} />
      <MatchSuggestionDrawer open={Boolean(matchLine)} statementLineId={matchLine} onClose={() => setMatchLine("")} onSaved={reload} />
      <ManualMatchDrawer
        open={Boolean(manualLine)}
        bankAccountId={data.id}
        preferredStatementLineId={manualLine}
        onClose={() => setManualLine("")}
        onSaved={reload}
      />
      <CreateBankEntryDrawer
        open={Boolean(createLine)}
        statementLineId={createLine}
        bankAccountId={data.id}
        entityId={data.holdingEntityId}
        onClose={() => setCreateLine("")}
        onSaved={(entryId) => navigate(`/ledger/entries/${entryId}`)}
      />
    </section>
  );
}

export function ReconciliationDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [action, setAction] = useState<"complete" | "reopen" | null>(null);
  const [matchOpen, setMatchOpen] = useState(false);
  const activity = useActivity("reconciliation", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/ledger/reconciliations/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  const showActions = canReconcile(user.role) || canReopen(user.role);
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Reconciliation" }]} />
      <DossierHeader title="Bank reconciliation" status={data.status} kpis={[
        { label: "Opening", value: formatMoney(data.openingBalanceCents, data.currency) },
        { label: "Closing", value: formatMoney(data.closingBalanceCents, data.currency) },
        { label: "Difference", value: formatMoney(data.differenceCents, data.currency) },
      ]} actions={showActions ? (
        <ActionsMenu>
          {canReconcile(user.role) && data.status === "open" ? (
            <button type="button" onClick={() => setMatchOpen(true)}>Manual match</button>
          ) : null}
          {canReconcile(user.role) && data.status === "open" ? (
            <button type="button" onClick={() => setAction("complete")}>Complete</button>
          ) : null}
          {canReopen(user.role) && data.status === "completed" ? (
            <button type="button" onClick={() => setAction("reopen")}>Reopen</button>
          ) : null}
        </ActionsMenu>
      ) : null} />
      {data.differenceCents !== 0 ? <p>The difference must be zero before this reconciliation can be completed.</p> : null}
      <h2>Outstanding ledger items</h2>
      <ul>{data.outstandingItems?.map((item: any) => (
        <li key={item.journalLineId}>{item.entryNumber} {formatDate(item.postingDate)} {formatMoney(item.amountCents, data.currency)}</li>
      ))}</ul>
      <ActivityFeed items={activity} />
      <ManualMatchDrawer
        open={matchOpen}
        reconciliationId={data.id}
        bankAccountId={data.bankAccountId}
        outstanding={data.outstandingItems ?? []}
        onClose={() => setMatchOpen(false)}
        onSaved={reload}
      />
      <ReasonActionDrawer
        open={action !== null}
        title={action === "reopen" ? "Reopen reconciliation" : "Complete reconciliation"}
        confirmLabel={action === "reopen" ? "Reopen" : "Complete"}
        requireReason={action === "reopen"}
        onClose={() => setAction(null)}
        onConfirm={async (reason) => {
          if (action === "complete") {
            await api.postFinancial(`/api/v1/ledger/reconciliations/${data.id}/complete`, {});
          } else {
            await api.postFinancial(`/api/v1/ledger/reconciliations/${data.id}/reopen`, { reason });
          }
          await reload();
        }}
      />
    </section>
  );
}
