import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { formatMoney } from "../../format";
import { canClosePeriod, canFullPost, canLogPayments, canPostCharges, canReconcile, canRecordExpenses, canSetupLedger } from "./permissions";
import { LogPaymentDrawer, PostChargeDrawer, RecordExpenseDrawer, SetupLedgerDrawer } from "./LedgerWorkflows";

const TABS = [
  "Journal", "Chart of Accounts", "Receivables", "Aging", "Expenses & Payables",
  "Security Deposits", "Bank Reconciliation", "Reports", "Periods",
] as const;

export function LedgerPage({ user }: { user: AuthUser }) {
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
  const [report, setReport] = useState<any>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [chargeOpen, setChargeOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [agreementId, setAgreementId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [agreements, setAgreements] = useState<any[]>([]);

  async function reload() {
    const entityQuery = entityId ? `&holdingEntityId=${entityId}` : "";
    setEntries((await api.get<Page<any>>(`/api/v1/ledger/entries?limit=200${entityQuery}`)).items);
    setAccounts((await api.get<Page<any>>(`/api/v1/ledger/accounts?limit=200${entityQuery}`)).items);
    setCharges((await api.get<Page<any>>(`/api/v1/ledger/charges?limit=200${entityQuery}`)).items);
    setPayments((await api.get<Page<any>>(`/api/v1/ledger/payments?limit=200${entityQuery}`)).items);
    setAging((await api.get<{ items: any[] }>(`/api/v1/ledger/aging${entityId ? `?holdingEntityId=${entityId}` : ""}`)).items);
    setExpenses((await api.get<Page<any>>(`/api/v1/ledger/expenses?limit=200${entityQuery}`)).items);
    setBanks((await api.get<Page<any>>(`/api/v1/ledger/bank-accounts?limit=200${entityQuery}`)).items);
    setRecons((await api.get<Page<any>>("/api/v1/ledger/reconciliations?limit=200")).items);
    setPeriods((await api.get<Page<any>>(`/api/v1/ledger/periods?limit=200${entityQuery}`)).items);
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

  useEffect(() => { reload().catch(() => undefined); }, [entityId]);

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
      {tab === "Security Deposits" ? <p>Open an Agreement dossier to review deposit required, held, and settlement history.</p> : null}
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
          {canReconcile(user.role) ? <BankTools entityId={entityId} banks={banks} onDone={reload} /> : null}
        </div>
      ) : null}
      {tab === "Reports" ? <ReportsPanel entityId={entityId} report={report} setReport={setReport} /> : null}
      {tab === "Periods" ? (
        <div className="stack">
          <DataTable
            columns={[{ key: "range", label: "Period" }, { key: "status", label: "Status" }, { key: "actions", label: "Actions" }]}
            rows={periods.map((period) => ({
              range: `${period.startDate} → ${period.endDate}`,
              status: period.status,
              actions: (
                <span className="row">
                  {canClosePeriod(user.role) && period.status === "open" ? (
                    <button type="button" onClick={async () => { await api.postFinancial(`/api/v1/ledger/periods/${period.id}/close`, {}); reload(); }}>Close</button>
                  ) : null}
                  {user.role === "owner_admin" && period.status === "closed" ? (
                    <button type="button" onClick={async () => { await api.postFinancial(`/api/v1/ledger/periods/${period.id}/reopen`, { reason: "Owner reopen" }); reload(); }}>Reopen</button>
                  ) : null}
                </span>
              ),
            }))}
          />
        </div>
      ) : null}
      <SetupLedgerDrawer open={setupOpen} entityId={entityId} onClose={() => setSetupOpen(false)} onSaved={reload} />
      <PostChargeDrawer open={chargeOpen} agreementId={agreementId} onClose={() => setChargeOpen(false)} onSaved={() => reload()} />
      <LogPaymentDrawer open={payOpen} agreementId={agreementId} partyId={partyId} onClose={() => setPayOpen(false)} onSaved={() => reload()} />
      <RecordExpenseDrawer open={expenseOpen} entityId={entityId} onClose={() => setExpenseOpen(false)} onSaved={() => reload()} />
      {canFullPost(user.role) ? null : null}
    </section>
  );
}

function ReportsPanel({ entityId, report, setReport }: { entityId: string; report: any; setReport: (value: any) => void }) {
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
      </div>
      {report ? (
        <div>
          {Object.entries(report.totalsByCurrency ?? {}).map(([currency, totals]: any) => (
            <div key={currency}>
              <h2>{currency}</h2>
              <pre>{JSON.stringify(totals, null, 2)}</pre>
              {(totals.entryIds ?? []).map((id: string) => <div key={id}><Link to={`/ledger/entries/${id}`}>Journal entry</Link></div>)}
            </div>
          ))}
        </div>
      ) : <p>Select a report to view derived totals.</p>}
    </div>
  );
}

function BankTools({ entityId, banks, onDone }: { entityId: string; banks: any[]; onDone: () => void }) {
  const [csv, setCsv] = useState("date,description,amount,reference\n2026-01-15,Sample deposit,100.00,REF-1");
  const [preview, setPreview] = useState<any>(null);
  const bankId = banks[0]?.id;
  return (
    <div className="stack">
      <button type="button" onClick={async () => {
        const accounts = await api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`);
        const cash = accounts.items.find((item) => item.systemKey === "cash_operating") ?? accounts.items.find((item) => item.classification === "cash");
        if (!cash) return;
        await api.postFinancial("/api/v1/ledger/bank-accounts", { holdingEntityId: entityId, name: "Operating Bank", ledgerAccountId: cash.id, last4: "0000" });
        onDone();
      }}>Add bank account</button>
      {bankId ? (
        <>
          <label>CSV<textarea value={csv} onChange={(e) => setCsv(e.target.value)} /></label>
          <button type="button" onClick={async () => setPreview(await api.post(`/api/v1/ledger/bank-accounts/${bankId}/imports/preview`, {
            csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
          }))}>Preview import</button>
          {preview ? <p>{preview.rows?.length ?? 0} rows previewed.</p> : null}
          <button type="button" onClick={async () => {
            await api.postFinancial(`/api/v1/ledger/bank-accounts/${bankId}/imports`, {
              csvText: csv, mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
            });
            onDone();
          }}>Commit import</button>
        </>
      ) : null}
    </div>
  );
}
