import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { formatMoney } from "../../format";
import {
  canClosePeriod, canFullPost, canLogPayments, canManageDeposits, canPostCharges,
  canReconcile, canRecordExpenses, canRefundCredits, canReopen, canSetupLedger,
} from "./permissions";
import {
  BankAccountDrawer, CreditDrawer, CreatePeriodDrawer, CreateReconciliationDrawer, CsvImportDrawer,
  DepositReceiptDrawer, LogPaymentDrawer, ManualEntryDrawer, OpeningBalanceDrawer, PostChargeDrawer,
  ReasonActionDrawer, RecordExpenseDrawer, SetupLedgerDrawer, SettlementDrawer,
} from "./LedgerWorkflows";

const TABS = [
  "Journal", "Chart of Accounts", "Receivables", "Aging", "Expenses & Payables",
  "Security Deposits", "Bank Reconciliation", "Reports", "Periods",
] as const;

export function LedgerPage({ user }: { user: AuthUser }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<(typeof TABS)[number]>("Journal");
  const [entities, setEntities] = useState<Array<{ id: string; legalName: string }>>([]);
  const [entityId, setEntityId] = useState("");
  const [entries, setEntries] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [charges, setCharges] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [aging, setAging] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [banks, setBanks] = useState<any[]>([]);
  const [recons, setRecons] = useState<any[]>([]);
  const [periods, setPeriods] = useState<any[]>([]);
  const [deposits, setDeposits] = useState<any>(null);
  const [report, setReport] = useState<any>(null);
  const [glAccountId, setGlAccountId] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [chargeOpen, setChargeOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [creditMode, setCreditMode] = useState<"allocate" | "refund" | null>(null);
  const [depositOpen, setDepositOpen] = useState(false);
  const [openingOpen, setOpeningOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [reconOpen, setReconOpen] = useState(false);
  const [periodCreateOpen, setPeriodCreateOpen] = useState(false);
  const [periodAction, setPeriodAction] = useState<{ id: string; kind: "close" | "reopen" } | null>(null);
  const [agreementId, setAgreementId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [agreements, setAgreements] = useState<any[]>([]);

  async function reload() {
    const entityQuery = entityId ? `&holdingEntityId=${entityId}` : "";
    setEntries((await api.get<Page<any>>(`/api/v1/ledger/entries?limit=200${entityQuery}`)).items);
    const accountPage = await api.get<Page<any>>(`/api/v1/ledger/accounts?limit=200${entityQuery}`);
    setAccounts(accountPage.items);
    if (!glAccountId && accountPage.items[0]) setGlAccountId(accountPage.items[0].id);
    setCharges((await api.get<Page<any>>(`/api/v1/ledger/charges?limit=200${entityQuery}`)).items);
    setPayments((await api.get<Page<any>>(`/api/v1/ledger/payments?limit=200${entityQuery}`)).items);
    setAging((await api.get<{ items: any[] }>(`/api/v1/ledger/aging${entityId ? `?holdingEntityId=${entityId}` : ""}`)).items);
    setExpenses((await api.get<Page<any>>(`/api/v1/ledger/expenses?limit=200${entityQuery}`)).items);
    setBanks((await api.get<Page<any>>(`/api/v1/ledger/bank-accounts?limit=200${entityQuery}`)).items);
    setRecons((await api.get<Page<any>>("/api/v1/ledger/reconciliations?limit=200")).items);
    setPeriods((await api.get<Page<any>>(`/api/v1/ledger/periods?limit=200${entityQuery}`)).items);
    if (agreementId) {
      setDeposits(await api.get(`/api/v1/ledger/deposits?agreementId=${agreementId}`).catch(() => null));
    }
  }

  useEffect(() => {
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200").then((page) => {
      setEntities(page.items);
      if (!entityId && page.items[0]) setEntityId(page.items[0].id);
    });
    api.get<Page<any>>("/api/v1/agreements?limit=200").then((page) => {
      setAgreements(page.items);
      if (page.items[0]) {
        setAgreementId(page.items[0].id);
        setPartyId(page.items[0].parties?.[0]?.id ?? "");
      }
    });
  }, []);

  useEffect(() => { reload().catch(() => undefined); }, [entityId, agreementId]);

  return (
    <section className="stack">
      <h1>Ledger</h1>
      <div className="row">
        <label>Holding Entity
          <select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
          </select>
        </label>
        <label>Agreement
          <select value={agreementId} onChange={(e) => {
            setAgreementId(e.target.value);
            const match = agreements.find((item) => item.id === e.target.value);
            setPartyId(match?.parties?.[0]?.id ?? "");
          }}>
            {agreements.map((agreement) => <option key={agreement.id} value={agreement.id}>{agreement.code}</option>)}
          </select>
        </label>
        {canSetupLedger(user.role) ? <button type="button" onClick={() => setSetupOpen(true)}>Set up ledger</button> : null}
        {canPostCharges(user.role) ? <button type="button" onClick={() => setChargeOpen(true)}>Post Charge</button> : null}
        {canLogPayments(user.role) ? <button type="button" onClick={() => setPayOpen(true)}>Log Payment</button> : null}
        {canRecordExpenses(user.role) ? <button type="button" onClick={() => setExpenseOpen(true)}>Record Expense</button> : null}
        {canFullPost(user.role) ? <button type="button" onClick={() => setOpeningOpen(true)}>Opening balances</button> : null}
        {canFullPost(user.role) ? <button type="button" onClick={() => setManualOpen(true)}>Manual entry</button> : null}
      </div>
      <div className="tabs">
        {TABS.map((item) => (
          <button key={item} type="button" className={tab === item ? "active" : ""} onClick={() => setTab(item)}>{item}</button>
        ))}
      </div>
      {tab === "Journal" ? (
        entries.length === 0 ? <p>No journal entries yet. Set up the ledger and record opening balances to begin.</p> : (
          <DataTable
            columns={[{ key: "number", label: "Entry" }, { key: "date", label: "Date" }, { key: "source", label: "Source" }, { key: "memo", label: "Memo" }]}
            rows={entries.map((entry) => ({
              number: <Link to={`/ledger/entries/${entry.id}`}>{entry.entryNumber}</Link>,
              date: entry.postingDate,
              source: entry.sourceType,
              memo: entry.memo ?? "—",
            }))}
          />
        )
      ) : null}
      {tab === "Chart of Accounts" ? (
        <DataTable
          columns={[{ key: "code", label: "Code" }, { key: "name", label: "Name" }, { key: "type", label: "Type" }, { key: "status", label: "Status" }]}
          rows={accounts.map((account) => ({
            code: <Link to={`/ledger/accounts/${account.id}`}>{account.code}</Link>,
            name: account.name,
            type: account.type,
            status: account.isActive ? "active" : "inactive",
          }))}
        />
      ) : null}
      {tab === "Receivables" ? (
        <div className="stack">
          <div className="row">
            {canLogPayments(user.role) ? <button type="button" onClick={() => setCreditMode("allocate")}>Allocate credit</button> : null}
            {canRefundCredits(user.role) ? <button type="button" onClick={() => setCreditMode("refund")}>Refund credit</button> : null}
          </div>
          <h2>Charges (money owed)</h2>
          <DataTable
            columns={[{ key: "id", label: "Charge" }, { key: "type", label: "Type" }, { key: "amount", label: "Amount" }, { key: "status", label: "Status" }]}
            rows={charges.map((charge) => ({
              id: <Link to={`/ledger/charges/${charge.id}`}>{charge.chargeType}</Link>,
              type: charge.chargeType,
              amount: formatMoney(charge.amountCents, charge.currency),
              status: charge.status,
            }))}
          />
          <h2>Payments (money in)</h2>
          <DataTable
            columns={[{ key: "id", label: "Payment" }, { key: "amount", label: "Amount" }, { key: "ref", label: "Reference" }]}
            rows={payments.map((payment) => ({
              id: <Link to={`/ledger/payments/${payment.id}`}>{payment.paymentDate}</Link>,
              amount: formatMoney(payment.amountCents, payment.currency),
              ref: payment.reference ?? "—",
            }))}
          />
        </div>
      ) : null}
      {tab === "Aging" ? (
        <DataTable
          columns={[
            { key: "agreement", label: "Agreement" }, { key: "current", label: "Current" }, { key: "d30", label: "1–30" },
            { key: "d60", label: "31–60" }, { key: "d90", label: "61–90" }, { key: "d90p", label: "90+" }, { key: "credit", label: "Unapplied credit" },
          ]}
          rows={aging.map((row) => ({
            agreement: <Link to={`/agreements/${row.agreementId}`}>{row.agreementId}</Link>,
            current: row.currentCents, d30: row.days1to30Cents, d60: row.days31to60Cents, d90: row.days61to90Cents, d90p: row.days90PlusCents, credit: row.unappliedCreditCents,
          }))}
        />
      ) : null}
      {tab === "Expenses & Payables" ? (
        <DataTable
          columns={[{ key: "id", label: "Expense" }, { key: "amount", label: "Amount" }, { key: "status", label: "Status" }]}
          rows={expenses.map((expense) => ({
            id: <Link to={`/ledger/expenses/${expense.id}`}>{expense.expenseDate}</Link>,
            amount: formatMoney(expense.amountCents, expense.currency),
            status: expense.paymentStatus,
          }))}
        />
      ) : null}
      {tab === "Security Deposits" ? (
        <div className="stack">
          <p>Required {deposits?.requiredCents ?? "—"} · held {deposits?.heldCents ?? "—"}</p>
          <ul>{deposits?.history?.map((event: any) => (
            <li key={event.id}>{event.eventType} {event.amountCents} {event.reason ?? ""}</li>
          ))}</ul>
          {canManageDeposits(user.role) ? <button type="button" onClick={() => setDepositOpen(true)}>Receive deposit</button> : null}
          {canManageDeposits(user.role) ? <button type="button" onClick={() => setSettleOpen(true)}>Settle deposit</button> : null}
        </div>
      ) : null}
      {tab === "Bank Reconciliation" ? (
        <div className="stack">
          <DataTable
            columns={[{ key: "name", label: "Bank account" }, { key: "last4", label: "Last 4" }]}
            rows={banks.map((bank) => ({
              name: <Link to={`/ledger/bank-accounts/${bank.id}`}>{bank.name}</Link>,
              last4: bank.last4 ?? "—",
            }))}
          />
          <DataTable
            columns={[{ key: "id", label: "Reconciliation" }, { key: "status", label: "Status" }]}
            rows={recons.map((recon) => ({
              id: <Link to={`/ledger/reconciliations/${recon.id}`}>{recon.statementStart} → {recon.statementEnd}</Link>,
              status: recon.status,
            }))}
          />
          {canReconcile(user.role) ? <button type="button" onClick={() => setBankOpen(true)}>Add bank account</button> : null}
          {canReconcile(user.role) && banks[0] ? <button type="button" onClick={() => setCsvOpen(true)}>Import CSV</button> : null}
          {canReconcile(user.role) && banks[0] ? <button type="button" onClick={() => setReconOpen(true)}>Create reconciliation</button> : null}
        </div>
      ) : null}
      {tab === "Reports" ? (
        <ReportsPanel
          entityId={entityId}
          report={report}
          setReport={setReport}
          accounts={accounts}
          glAccountId={glAccountId}
          setGlAccountId={setGlAccountId}
        />
      ) : null}
      {tab === "Periods" ? (
        <div className="stack">
          {canSetupLedger(user.role) ? <button type="button" onClick={() => setPeriodCreateOpen(true)}>Create period</button> : null}
        <DataTable
          columns={[{ key: "range", label: "Period" }, { key: "status", label: "Status" }, { key: "actions", label: "Actions" }]}
          rows={periods.map((period) => ({
            range: `${period.startDate} → ${period.endDate}`,
            status: period.status,
            actions: (
              <span className="row">
                {canClosePeriod(user.role) && period.status === "open" ? (
                  <button type="button" onClick={() => setPeriodAction({ id: period.id, kind: "close" })}>Close</button>
                ) : null}
                {canReopen(user.role) && period.status === "closed" ? (
                  <button type="button" onClick={() => setPeriodAction({ id: period.id, kind: "reopen" })}>Reopen</button>
                ) : null}
              </span>
            ),
          }))}
        />
        </div>
      ) : null}
      <SetupLedgerDrawer open={setupOpen} entityId={entityId} onClose={() => setSetupOpen(false)} onSaved={reload} />
      <PostChargeDrawer open={chargeOpen} agreementId={agreementId} onClose={() => setChargeOpen(false)} onSaved={(id) => navigate(`/ledger/charges/${id}`)} />
      <LogPaymentDrawer open={payOpen} agreementId={agreementId} partyId={partyId} onClose={() => setPayOpen(false)} onSaved={(id) => navigate(`/ledger/payments/${id}`)} />
      <RecordExpenseDrawer open={expenseOpen} entityId={entityId} onClose={() => setExpenseOpen(false)} onSaved={(id) => navigate(`/ledger/expenses/${id}`)} />
      <SettlementDrawer open={settleOpen} agreementId={agreementId} onClose={() => setSettleOpen(false)} onSaved={reload} />
      <CreditDrawer open={creditMode !== null} agreementId={agreementId} mode={creditMode ?? "allocate"} onClose={() => setCreditMode(null)} onSaved={reload} />
      <DepositReceiptDrawer open={depositOpen} agreementId={agreementId} onClose={() => setDepositOpen(false)} onSaved={reload} />
      <OpeningBalanceDrawer open={openingOpen} entityId={entityId} onClose={() => setOpeningOpen(false)} onSaved={(id) => navigate(`/ledger/entries/${id}`)} />
      <ManualEntryDrawer open={manualOpen} entityId={entityId} onClose={() => setManualOpen(false)} onSaved={(id) => navigate(`/ledger/entries/${id}`)} />
      <BankAccountDrawer open={bankOpen} entityId={entityId} onClose={() => setBankOpen(false)} onSaved={reload} />
      <CsvImportDrawer open={csvOpen} bankAccountId={banks[0]?.id ?? ""} onClose={() => setCsvOpen(false)} onSaved={reload} />
      <CreateReconciliationDrawer open={reconOpen} banks={banks} onClose={() => setReconOpen(false)} onSaved={(id) => navigate(`/ledger/reconciliations/${id}`)} />
      <CreatePeriodDrawer open={periodCreateOpen} entityId={entityId} onClose={() => setPeriodCreateOpen(false)} onSaved={reload} />
      <ReasonActionDrawer
        open={periodAction !== null}
        title={periodAction?.kind === "reopen" ? "Reopen period" : "Close period"}
        confirmLabel={periodAction?.kind === "reopen" ? "Reopen" : "Close"}
        requireReason={periodAction?.kind === "reopen"}
        onClose={() => setPeriodAction(null)}
        onConfirm={async (reason) => {
          if (!periodAction) return;
          if (periodAction.kind === "close") {
            await api.postFinancial(`/api/v1/ledger/periods/${periodAction.id}/close`, {});
          } else {
            await api.postFinancial(`/api/v1/ledger/periods/${periodAction.id}/reopen`, { reason });
          }
          await reload();
        }}
      />
    </section>
  );
}

function ReportsPanel({
  entityId, report, setReport, accounts, glAccountId, setGlAccountId,
}: {
  entityId: string;
  report: any;
  setReport: (value: any) => void;
  accounts: any[];
  glAccountId: string;
  setGlAccountId: (id: string) => void;
}) {
  const from = `${new Date().getFullYear()}-01-01`;
  const to = new Date().toISOString().slice(0, 10);
  const qs = `from=${from}&to=${to}${entityId ? `&holdingEntityId=${entityId}` : ""}`;
  return (
    <div className="stack">
      <div className="row">
        <button type="button" onClick={async () => setReport(await api.get(`/api/v1/ledger/reports/profit-and-loss?${qs}`))}>Profit & Loss</button>
        <button type="button" onClick={async () => setReport(await api.get(`/api/v1/ledger/reports/noi?${qs}`))}>NOI</button>
        <button type="button" onClick={async () => setReport(await api.get(`/api/v1/ledger/reports/cash-flow?${qs}`))}>Cash flow</button>
        <button type="button" onClick={async () => setReport(await api.get(`/api/v1/ledger/reports/trial-balance?asOf=${to}${entityId ? `&holdingEntityId=${entityId}` : ""}`))}>Trial balance</button>
        <label>General ledger account
          <select value={glAccountId} onChange={(e) => setGlAccountId(e.target.value)}>
            {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={async () => setReport(await api.get(`/api/v1/ledger/reports/general-ledger?accountId=${glAccountId}&from=${from}&to=${to}`))}>General ledger</button>
      </div>
      {report?.items ? (
        <DataTable
          columns={[{ key: "date", label: "Date" }, { key: "entry", label: "Entry" }, { key: "debit", label: "Debit" }, { key: "credit", label: "Credit" }, { key: "balance", label: "Balance" }]}
          rows={report.items.map((item: any) => ({
            date: item.postingDate,
            entry: <Link to={`/ledger/entries/${item.entryId}`}>{item.entryId}</Link>,
            debit: item.debitCents,
            credit: item.creditCents,
            balance: item.runningBalanceCents,
          }))}
        />
      ) : null}
      {report?.totalsByCurrency ? Object.entries(report.totalsByCurrency).map(([currency, totals]: any) => (
        <div key={currency} className="stack">
          <h2>{currency}</h2>
          <DataTable
            columns={[{ key: "metric", label: "Metric" }, { key: "amount", label: "Amount" }]}
            rows={Object.entries(totals)
              .filter(([, value]) => typeof value === "number")
              .map(([metric, value]) => ({ metric, amount: formatMoney(Number(value), currency) }))}
          />
          {totals.categories ? (
            <DataTable
              columns={[{ key: "category", label: "Cash flow category" }, { key: "amount", label: "Amount" }]}
              rows={[
                ["operating", "Operating"],
                ["deposits", "Deposits"],
                ["financing_owner", "Financing & owner"],
                ["investing_capital", "Investing & capital"],
                ["other", "Other"],
              ].map(([key, label]) => ({
                category: label,
                amount: formatMoney(Number(totals.categories[key] ?? 0), currency),
              }))}
            />
          ) : null}
          {totals.accounts ? (
            <DataTable
              columns={[{ key: "code", label: "Account" }, { key: "debit", label: "Debit" }, { key: "credit", label: "Credit" }]}
              rows={totals.accounts.map((account: any) => ({
                code: `${account.code} ${account.name}`,
                debit: formatMoney(account.debitCents, currency),
                credit: formatMoney(account.creditCents, currency),
              }))}
            />
          ) : null}
          {(totals.entryIds ?? []).map((id: string) => <div key={id}><Link to={`/ledger/entries/${id}`}>Journal entry</Link></div>)}
        </div>
      )) : (!report?.items ? <p>Select a report to view derived totals.</p> : null)}
    </div>
  );
}
