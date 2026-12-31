import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { ActionsMenu } from "../../components/ActionsMenu";
import { ActivityFeed } from "../../components/ActivityFeed";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { ConfirmDrawer } from "../../components/ConfirmDrawer";
import { DossierHeader } from "../../components/DossierHeader";
import { canMutateOps, canRecordWorkOrderExpense } from "../vault/labels";
import { centsToInput, formatDate, formatMoney, inputToCents, labelFor, tryParseCents } from "../../format";
import { MoneyField } from "../../components/MoneyField";
import { localToday } from "../../format";

export function WorkOrderDossier({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const [data, setData] = useState<any>(null);
  const [activity, setActivity] = useState<any[]>([]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [mode, setMode] = useState<"record" | "link">("record");
  const [accounts, setAccounts] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [parties, setParties] = useState<any[]>([]);
  const [accountId, setAccountId] = useState("");
  const [amountCents, setAmountCents] = useState("25.00");
  const [expenseDate, setExpenseDate] = useState(localToday());
  const [expenseId, setExpenseId] = useState("");
  const [vendorPartyId, setVendorPartyId] = useState("");
  const [assignToMe, setAssignToMe] = useState(false);

  async function reload() {
    if (!id) return;
    const order = await api.get<any>(`/api/v1/operations/work-orders/${id}`);
    setData(order);
    const feed = await api.get<{ items: any[] }>(`/api/v1/activity?targetType=work_order&targetId=${id}`);
    setActivity(feed.items);
    api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${order.holdingEntityId}&limit=200`).then((page) => {
      const expenseAccounts = page.items.filter((account) => account.type === "expense");
      setAccounts(expenseAccounts);
      if (!accountId && expenseAccounts[0]) setAccountId(expenseAccounts[0].id);
    }).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/ledger/expenses?holdingEntityId=${order.holdingEntityId}&limit=50`).then((page) => setExpenses(page.items)).catch(() => undefined);
    api.get<Page<any>>("/api/v1/parties?limit=200").then((page) => setParties(page.items)).catch(() => undefined);
    setVendorPartyId(order.vendorPartyId ?? "");
    setAssignToMe(order.assigneeUserId === user.id);
  }
  useEffect(() => { reload().catch(() => undefined); }, [id]);
  if (!data) return <p>Loading…</p>;
  async function transition(status: string, nextReason?: string) {
    await api.post(`/api/v1/operations/work-orders/${id}/transition`, { expectedVersion: data.version, status, reason: nextReason });
    await reload();
  }
  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Operations", to: "/operations?section=work-orders" }, { label: data.number }]} />
      <DossierHeader title={`${data.number} ${data.title}`} status={data.status} kpis={[
        { label: "Priority", value: labelFor(data.priority) },
        { label: "Estimated cost", value: formatMoney(data.estimatedCostCents, data.currency) },
        { label: "Actual cost", value: formatMoney(data.actualCostCents, data.currency) },
      ]} actions={(canMutateOps(user.role) || canRecordWorkOrderExpense(user.role)) ? (
        <ActionsMenu>
          {canMutateOps(user.role) && data.status !== "cancelled" && data.status !== "completed" ? <button type="button" onClick={() => setAssignOpen(true)}>Assign</button> : null}
          {canMutateOps(user.role) && data.status === "open" ? <button type="button" onClick={() => transition("in_progress")}>Start</button> : null}
          {canMutateOps(user.role) && data.status === "in_progress" ? <button type="button" onClick={() => transition("completed")}>Complete</button> : null}
          {canMutateOps(user.role) && data.status !== "cancelled" && data.status !== "completed" ? <button type="button" onClick={() => { setReason(""); setCancelOpen(true); }}>Cancel</button> : null}
          {canRecordWorkOrderExpense(user.role) ? <button type="button" onClick={() => setExpenseOpen(true)}>Record or link expense</button> : null}
        </ActionsMenu>
      ) : null} />
      <p>{data.description ?? "No description."}</p>
      <p>Asset: {data.assetId ? <Link to={`/assets/${data.assetId}`}>{data.assetName ?? "Unavailable record"}</Link> : "—"}</p>
      {data.spaceId ? <p>Space: <Link to={`/spaces/${data.spaceId}`}>{data.spaceCode ? `${data.spaceCode} ${data.spaceName ?? ""}` : "Unavailable record"}</Link></p> : null}
      <p>Assignee: {data.assigneeName ?? "Unassigned"}</p>
      <p>Due date: {formatDate(data.dueDate)}</p>
      <p>Vendor: {data.vendorPartyId ? <Link to={`/parties/${data.vendorPartyId}`}>{parties.find((party) => party.id === data.vendorPartyId)?.displayName ?? "Unavailable record"}</Link> : "Unassigned"}</p>
      <h2>Activity</h2>
      <ActivityFeed items={activity} />
      <ConfirmDrawer
        title="Assign work order"
        open={assignOpen}
        onClose={() => setAssignOpen(false)}
        summary={`Assign ${data.number}${assignToMe ? ` to ${user.fullName}` : ""}${vendorPartyId ? ` with vendor ${parties.find((party) => party.id === vendorPartyId)?.displayName ?? vendorPartyId}` : ""}.`}
        confirmLabel="Assign work order"
        onConfirm={async () => {
          await api.patch(`/api/v1/operations/work-orders/${id}`, {
            expectedVersion: data.version,
            vendorPartyId: vendorPartyId || null,
            assigneeUserId: assignToMe ? user.id : data.assigneeUserId,
          });
          await reload();
        }}
      >
        <label>Vendor
          <select value={vendorPartyId} onChange={(event) => setVendorPartyId(event.target.value)}>
            <option value="">Unassigned</option>
            {parties.map((party) => <option key={party.id} value={party.id}>{party.displayName}</option>)}
          </select>
        </label>
        <label className="row"><input type="checkbox" checked={assignToMe} onChange={(event) => setAssignToMe(event.target.checked)} /> Assign to me</label>
      </ConfirmDrawer>
      <ConfirmDrawer
        title="Cancel work order"
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        summary={`Cancel ${data.number}.`}
        confirmLabel="Cancel work order"
        onConfirm={async () => {
          if (!reason.trim()) throw new Error("Cancellation requires a reason");
          await transition("cancelled", reason);
        }}
      >
        <label>Cancellation reason<input value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      </ConfirmDrawer>
      <ConfirmDrawer
        title="Record or link expense"
        open={expenseOpen}
        onClose={() => setExpenseOpen(false)}
        summary={mode === "record" ? `Record a paid expense of ${formatMoney(tryParseCents(amountCents || "0"), data.currency)} on ${data.number}.` : `Link ${(() => { const expense = expenses.find((item) => item.id === expenseId); return expense ? `${formatDate(expense.expenseDate)} · ${expense.reference ?? expense.description ?? "Expense"} · ${formatMoney(expense.amountCents, expense.currency)}` : "the selected expense"; })()} to ${data.number}.`}
        confirmLabel={mode === "record" ? "Record expense" : "Link expense"}
        onConfirm={async () => {
          await api.postFinancial(`/api/v1/operations/work-orders/${id}/expenses`, mode === "record" ? {
            expectedVersion: data.version,
            mode: "record",
            expense: {
              holdingEntityId: data.holdingEntityId,
              accountId,
              amountCents: inputToCents(amountCents),
              expenseDate,
              paidNow: true,
            },
          } : {
            expectedVersion: data.version,
            mode: "link",
            expenseId,
          });
          await reload();
        }}
      >
        <label>Mode
          <select value={mode} onChange={(event) => setMode(event.target.value as "record" | "link")}>
            <option value="record">Record expense</option>
            <option value="link">Link existing expense</option>
          </select>
        </label>
        {mode === "record" ? (
          <>
            <label>Account
              <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <MoneyField label="Amount" currency={data.currency ?? "CAD"} value={amountCents} onChange={setAmountCents} required />
            <label>Expense date<input type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} /></label>
          </>
        ) : (
          <label>Expense
            <select value={expenseId} onChange={(event) => setExpenseId(event.target.value)}>
              <option value="">Select expense</option>
              {expenses.map((expense) => <option key={expense.id} value={expense.id}>{formatDate(expense.expenseDate)} · {expense.reference ?? "Expense"} · {formatMoney(expense.amountCents, expense.currency)}</option>)}
            </select>
          </label>
        )}
      </ConfirmDrawer>
    </section>
  );
}
