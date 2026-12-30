import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { DossierHeader } from "../../components/DossierHeader";
import { formatMoney } from "../../format";
import { canFullPost } from "./permissions";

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
  const [data, setData] = useState<any>(null);
  const [tab, setTab] = useState("Lines");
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
          <button type="button" onClick={async () => {
            await api.postFinancial(`/api/v1/ledger/entries/${data.id}/reverse`, { reason: "Correction", postingDate: data.postingDate });
          }}>Reverse</button>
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
  const activity = useActivity("expense", id);
  useEffect(() => { if (id) api.get(`/api/v1/ledger/expenses/${id}`).then(setData); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Expense" }]} />
      <DossierHeader title="Expense" status={data.paymentStatus} kpis={[
        { label: "Amount", value: formatMoney(data.amountCents, data.currency) },
        { label: "Open", value: formatMoney(data.openCents, data.currency) },
        { label: "Date", value: data.expenseDate },
      ]} actions={data.openCents > 0 ? (
        <ActionsMenu>
          <button type="button" onClick={async () => {
            await api.postFinancial(`/api/v1/ledger/expenses/${data.id}/payments`, {
              amountCents: data.openCents, paymentDate: data.expenseDate, method: "bank_transfer",
            });
            setData(await api.get(`/api/v1/ledger/expenses/${data.id}`));
          }}>Pay bill</button>
        </ActionsMenu>
      ) : null} />
      {data.journalEntryId ? <Link to={`/ledger/entries/${data.journalEntryId}`}>Journal entry</Link> : null}
      <ActivityFeed items={activity} />
      <span hidden>{user.role}</span>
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

export function BankAccountDossier() {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [lines, setLines] = useState<any[]>([]);
  const activity = useActivity("bank_account", id);
  useEffect(() => {
    if (!id) return;
    api.get(`/api/v1/ledger/bank-accounts/${id}`).then(setData);
    api.get<{ items: any[] }>(`/api/v1/ledger/bank-accounts/${id}/statement-lines?limit=200`).then((page) => setLines(page.items));
  }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: data.name }]} />
      <DossierHeader title={data.name} status="active" kpis={[
        { label: "Currency", value: data.currency },
        { label: "Last 4", value: data.last4 ?? "—" },
        { label: "Lines", value: String(lines.length) },
      ]} />
      <ul>{lines.map((line) => <li key={line.id}>{line.postedDate} {line.description} {line.amountCents} ({line.status})</li>)}</ul>
      <ActivityFeed items={activity} />
    </section>
  );
}

export function ReconciliationDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const activity = useActivity("reconciliation", id);
  async function reload() { if (id) setData(await api.get(`/api/v1/ledger/reconciliations/${id}`)); }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Ledger", to: "/ledger" }, { label: "Reconciliation" }]} />
      <DossierHeader title="Bank reconciliation" status={data.status} kpis={[
        { label: "Opening", value: String(data.openingBalanceCents) },
        { label: "Closing", value: String(data.closingBalanceCents) },
        { label: "Difference", value: String(data.differenceCents) },
      ]} actions={(
        <ActionsMenu>
          {data.status === "open" ? (
            <button type="button" onClick={async () => { await api.postFinancial(`/api/v1/ledger/reconciliations/${data.id}/complete`, {}); reload(); }}>Complete</button>
          ) : null}
          {user.role === "owner_admin" && data.status === "completed" ? (
            <button type="button" onClick={async () => { await api.postFinancial(`/api/v1/ledger/reconciliations/${data.id}/reopen`, { reason: "Owner reopen" }); reload(); }}>Reopen</button>
          ) : null}
        </ActionsMenu>
      )} />
      {data.differenceCents !== 0 ? <p>The difference must be zero before this reconciliation can be completed.</p> : null}
      <ActivityFeed items={activity} />
    </section>
  );
}
