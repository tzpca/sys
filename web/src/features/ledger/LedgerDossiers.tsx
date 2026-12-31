import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { formatMoney } from "../../format";
import { canFullPost, canReconcile, canRecordExpenses, canReopen } from "./permissions";
import {
  AdjustEntryDrawer, CreateBankEntryDrawer, ManualMatchDrawer, MatchSuggestionDrawer, PayBillDrawer, ReasonActionDrawer, ReverseEntryDrawer,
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
        { label: "Date", value: data.postingDate },
        { label: "Currency", value: data.currency },
        { label: "Reference", value: data.reference ?? "—" },
      ]} actions={canFullPost(user.role) ? (
        <ActionsMenu>
          <button type="button" onClick={() => setReverseOpen(true)}>Reverse</button>
          <button type="button" onClick={() => setAdjustOpen(true)}>Adjust</button>
        </ActionsMenu>
      ) : null} />
      <div className="tabs">
        {["Lines", "Links", "Activity"].map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Lines" ? (
        <ul>{data.lines?.map((line: any) => (
          <li key={line.id}>{line.accountCode} {line.accountName}: debit {line.debitCents} / credit {line.creditCents}</li>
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

export function PaymentDossier() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const activity = useActivity("payment", id);
  useEffect(() => { if (id) api.get(`/api/v1/ledger/payments/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Payment" }]} />
      <DossierHeader title="Payment" status={data.method} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Unallocated", value: formatMoney(data.unallocatedCents, data.currency) },
        { label: "Reference", value: data.reference ?? "—" },
      ]} />
      <p><Link to={`/agreements/${data.agreementId}`}>Agreement</Link> · <Link to={`/parties/${data.partyId}`}>Party</Link></p>
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>Journal entry</Link> : null}
      <ActivityFeed items={activity} />
    </section>
  );
}

export function ChargeDossier() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const activity = useActivity("charge", id);
  useEffect(() => { if (id) api.get(`/api/v1/ledger/charges/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Charge" }]} />
      <DossierHeader title={data.chargeType} status={data.status} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Open", value: formatMoney(data.openCents, data.currency) },
        { label: "Due", value: data.dueDate },
      ]} />
      <p><Link to={`/agreements/${data.agreementId}`}>Agreement</Link></p>
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>Journal entry</Link> : null}
      <ActivityFeed items={activity} />
    </section>
  );
}

export function ExpenseDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [payOpen, setPayOpen] = useState(false);
  const activity = useActivity("expense", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/ledger/expenses/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Expense" }]} />
      <DossierHeader title="Expense" status={data.paymentStatus} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Open", value: formatMoney(data.openCents, data.currency) },
        { label: "Date", value: data.expenseDate },
      ]} actions={canRecordExpenses(user.role) && data.openCents > 0 ? (
        <ActionsMenu>
          <button type="button" onClick={() => setPayOpen(true)}>Pay bill</button>
        </ActionsMenu>
      ) : null} />
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>Journal entry</Link> : null}
      <ActivityFeed items={activity} />
      <PayBillDrawer open={payOpen} expense={data} onClose={() => setPayOpen(false)} onSaved={reload} />
    </section>
  );
}

export function AccountDossier() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const activity = useActivity("ledger_account", id);
  useEffect(() => { if (id) api.get(`/api/v1/ledger/accounts/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: data.code }]} />
      <DossierHeader title={`${data.code} ${data.name}`} status={data.isActive ? "active" : "inactive"} kpis={[
        { label: "Type", value: data.type },
        { label: "Classification", value: data.classification },
        { label: "System key", value: data.systemKey ?? "—" },
      ]} />
      <ActivityFeed items={activity} />
    </section>
  );
}

export function BankAccountDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [data, setData] = useState<any>(null);
  const [lines, setLines] = useState<any[]>([]);
  const [matchLine, setMatchLine] = useState("");
  const [createLine, setCreateLine] = useState("");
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
      ]} />
      <ul>{lines.map((line) => (
        <li key={line.id}>
          {line.postedDate} {line.description} {line.amountCents} ({line.status})
          {canReconcile(user.role) && line.status === "unmatched" ? (
            <span className="row">
              <button type="button" onClick={() => setMatchLine(line.id)}>Suggestions</button>
              <button type="button" onClick={() => setCreateLine(line.id)}>Create entry</button>
            </span>
          ) : null}
        </li>
      ))}</ul>
      <ActivityFeed items={activity} />
      <MatchSuggestionDrawer open={Boolean(matchLine)} statementLineId={matchLine} onClose={() => setMatchLine("")} onSaved={reload} />
      <CreateBankEntryDrawer
        open={Boolean(createLine)}
        statementLineId={createLine}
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
  const showActions = (canReconcile(user.role) && data.status === "open") || (canReopen(user.role) && data.status === "completed");
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Reconciliation" }]} />
      <DossierHeader title="Bank reconciliation" status={data.status} kpis={[
        { label: "Opening", value: String(data.openingBalanceCents) },
        { label: "Closing", value: String(data.closingBalanceCents) },
        { label: "Difference", value: String(data.differenceCents) },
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
        <li key={item.journalLineId}>{item.entryNumber} {item.postingDate} {item.amountCents}</li>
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
