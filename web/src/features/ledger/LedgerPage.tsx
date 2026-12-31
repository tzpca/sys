import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { formatDate, formatMoney, labelFor, markLedgerInitialized, setupLedgerButtonVisible } from "../../format";
import { ReportsPanel } from "./LedgerReports";
import {
  canClosePeriod, canFullPost, canLogPayments, canManageDeposits, canPostCharges,
  canReconcile, canRecordExpenses, canRefundCredits, canReopen, canSetupLedger,
} from "./permissions";
import {
  BankAccountDrawer, CreditDrawer, CreateBankEntryDrawer, CreatePeriodDrawer, CreateReconciliationDrawer, CsvImportDrawer,
  DepositReceiptDrawer, LogPaymentDrawer, ManualEntryDrawer, ManualMatchDrawer, MatchSuggestionDrawer, OpeningBalanceDrawer,
  PostChargeDrawer, ReasonActionDrawer, RecordExpenseDrawer, SetupLedgerDrawer, SettlementDrawer,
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
  const [statementLines, setStatementLines] = useState<any[]>([]);
  const [matchLine, setMatchLine] = useState("");
  const [manualLine, setManualLine] = useState("");
  const [createLine, setCreateLine] = useState("");
  const [reconAction, setReconAction] = useState<{ id: string; kind: "complete" | "reopen" } | null>(null);
  const [reconError, setReconError] = useState("");
  const [agreementId, setAgreementId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [agreements, setAgreements] = useState<any[]>([]);
  const [books, setBooks] = useState<Record<string, boolean>>({});
  const [setupEntityId, setSetupEntityId] = useState("");
  const [loading, setLoading] = useState(true);

  async function reload() {
    setLoading(true);
    const entityQuery = entityId ? `&holdingEntityId=${entityId}` : "";
    setEntries((await api.get<Page<any>>(`/api/v1/ledger/entries?limit=200${entityQuery}`)).items);
    const accountPage = await api.get<Page<any>>(`/api/v1/ledger/accounts?limit=200${entityQuery}`);
    setAccounts(accountPage.items);
    if (!glAccountId && accountPage.items[0]) setGlAccountId(accountPage.items[0].id);
    setCharges((await api.get<Page<any>>(`/api/v1/ledger/charges?limit=200${entityQuery}`)).items);
    setPayments((await api.get<Page<any>>(`/api/v1/ledger/payments?limit=200${entityQuery}`)).items);
    setAging((await api.get<{ items: any[] }>(`/api/v1/ledger/aging${entityId ? `?holdingEntityId=${entityId}` : ""}`)).items);
    setExpenses((await api.get<Page<any>>(`/api/v1/ledger/expenses?limit=200${entityQuery}`)).items);
    const bankPage = await api.get<Page<any>>(`/api/v1/ledger/bank-accounts?limit=200${entityQuery}`);
    setBanks(bankPage.items);
    const lines: any[] = [];
    for (const bank of bankPage.items) {
      const page = await api.get<Page<any>>(`/api/v1/ledger/bank-accounts/${bank.id}/statement-lines?limit=200`);
      lines.push(...page.items.map((line) => ({ ...line, bankName: bank.name })));
    }
    setStatementLines(lines);
    setRecons((await api.get<Page<any>>("/api/v1/ledger/reconciliations?limit=200")).items);
    const bookState: Record<string, boolean> = {};
    for (const entity of entities) {
      const result = await api.get<{ book: unknown }>(`/api/v1/ledger/books/by-entity/${entity.id}`).catch(() => ({ book: null }));
      bookState[entity.id] = Boolean(result.book);
    }
    setBooks(bookState);
    setPeriods((await api.get<Page<any>>(`/api/v1/ledger/periods?limit=200${entityQuery}`)).items);
    if (agreementId) {
      setDeposits(await api.get(`/api/v1/ledger/deposits?agreementId=${agreementId}`).catch(() => null));
    }
    setLoading(false);
  }

  useEffect(() => {
    api.get<Page<{ id: string; legalName: string }>>("/api/v1/entities?limit=200").then((page) => {
      setEntities(page.items);
      if (!entityId && page.items[0]) setEntityId(page.items[0].id);
    });
    api.get<Page<any>>("/api/v1/agreements?limit=200").then((page) => {
      setAgreements(page.items);
      const preferred = page.items.find((item) => item.status === "active") ?? page.items[0];
      if (preferred) {
        setAgreementId(preferred.id);
        setPartyId(preferred.parties?.[0]?.id ?? "");
      }
    });
  }, []);

  useEffect(() => { reload().catch(() => setLoading(false)); }, [entityId, agreementId, entities]);

  return (
    <section className="stack">
      <h1>Ledger</h1>
      {loading ? <p>Loading…</p> : null}
      <div className="row">
        <label>Holding Entity
          <select value={entityId} onChange={(e) => setEntityId(e.target.value)}>
            <option value="">All holding entities</option>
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
        {setupLedgerButtonVisible(canSetupLedger(user.role), books, entities.map((entity) => entity.id), entityId) ? (
          <button type="button" onClick={() => { setSetupEntityId(entityId || entities.find((entity) => books[entity.id] === false)?.id || ""); setSetupOpen(true); }}>Set up ledger</button>
        ) : null}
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
              date: formatDate(entry.postingDate),
              source: labelFor(entry.sourceType),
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
            type: labelFor(account.type),
            status: account.isActive ? "Active" : "Inactive",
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
              id: <Link to={`/ledger/charges/${charge.id}`}>{labelFor(charge.chargeType)} · {formatDate(charge.dueDate)} · {formatMoney(charge.amountCents, charge.currency)}</Link>,
              type: labelFor(charge.chargeType),
              amount: formatMoney(charge.amountCents, charge.currency),
              status: labelFor(charge.status),
            }))}
          />
          <h2>Payments (money in)</h2>
          <DataTable
            columns={[{ key: "id", label: "Payment" }, { key: "amount", label: "Amount" }, { key: "ref", label: "Reference" }]}
            rows={payments.map((payment) => ({
              id: <Link to={`/ledger/payments/${payment.id}`}>{formatDate(payment.paymentDate)}</Link>,
              amount: formatMoney(payment.amountCents, payment.currency),
              ref: payment.reference ?? "—",
            }))}
          />
        </div>
      ) : null}
      {tab === "Aging" ? (
        <DataTable
          columns={[
            { key: "agreement", label: "Agreement" }, { key: "current", label: "Current" }, { key: "d30", label: "1–30 days" },
            { key: "d60", label: "31–60 days" }, { key: "d90", label: "61–90 days" }, { key: "d90p", label: "Over 90 days" }, { key: "credit", label: "Unapplied credit" },
          ]}
          rows={aging.map((row) => ({
            agreement: <Link to={`/agreements/${row.agreementId}`}>{row.agreementCode ?? agreements.find((item) => item.id === row.agreementId)?.code ?? "Agreement"}</Link>,
            current: formatMoney(row.currentCents, row.currency), d30: formatMoney(row.days1to30Cents, row.currency), d60: formatMoney(row.days31to60Cents, row.currency), d90: formatMoney(row.days61to90Cents, row.currency), d90p: formatMoney(row.days90PlusCents, row.currency), credit: formatMoney(row.unappliedCreditCents, row.currency),
          }))}
        />
      ) : null}
      {tab === "Expenses & Payables" ? (
        <DataTable
          columns={[{ key: "id", label: "Expense" }, { key: "amount", label: "Amount" }, { key: "status", label: "Status" }]}
          rows={expenses.map((expense) => ({
            id: <Link to={`/ledger/expenses/${expense.id}`}>{formatDate(expense.expenseDate)}</Link>,
            amount: formatMoney(expense.amountCents, expense.currency),
            status: labelFor(expense.paymentStatus),
          }))}
        />
      ) : null}
      {tab === "Security Deposits" ? (
        <div className="stack">
          <p>Required {formatMoney(deposits?.requiredCents)} · held {formatMoney(deposits?.heldCents)}</p>
          <ul>{deposits?.history?.map((event: any) => (
            <li key={event.id}>{labelFor(event.eventType)} {formatMoney(event.amountCents, event.currency)} {event.reason ?? ""}</li>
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
            columns={[{ key: "id", label: "Reconciliation" }, { key: "status", label: "Status" }, { key: "actions", label: "Actions" }]}
            rows={recons.map((recon) => ({
              id: <Link to={`/ledger/reconciliations/${recon.id}`}>{formatDate(recon.statementStart)} → {formatDate(recon.statementEnd)}</Link>,
              status: labelFor(recon.status),
              actions: (
                <span className="row">
                  {canReconcile(user.role) && recon.status === "open" ? (
                    <button type="button" onClick={() => { setReconError(""); setReconAction({ id: recon.id, kind: "complete" }); }}>Complete reconciliation</button>
                  ) : null}
                  {canReopen(user.role) && recon.status === "completed" ? (
                    <button type="button" onClick={() => setReconAction({ id: recon.id, kind: "reopen" })}>Reopen</button>
                  ) : null}
                </span>
              ),
            }))}
          />
          <h2>Statement lines</h2>
          <DataTable
            columns={[{ key: "date", label: "Date" }, { key: "description", label: "Description" }, { key: "amount", label: "Amount" }, { key: "status", label: "Status" }, { key: "actions", label: "Actions" }]}
            rows={statementLines.map((line) => ({
              date: formatDate(line.postedDate),
              description: line.description,
              amount: <span className="num">{formatMoney(line.amountCents, line.currency)}</span>,
              status: labelFor(line.status),
              actions: canReconcile(user.role) && line.status === "unmatched" ? (
                <span className="row">
                  <button type="button" onClick={() => setMatchLine(line.id)}>Suggestions</button>
                  <button type="button" onClick={() => setManualLine(line.id)}>Manual match</button>
                  <button type="button" onClick={() => setCreateLine(line.id)}>Create entry</button>
                </span>
              ) : "—",
            }))}
          />
          {reconError ? <p role="alert">{reconError}</p> : null}
          {canReconcile(user.role) ? <button type="button" onClick={() => setBankOpen(true)}>Add bank account</button> : null}
          {canReconcile(user.role) && banks[0] ? <button type="button" onClick={() => setCsvOpen(true)}>Import CSV</button> : null}
          {canReconcile(user.role) && banks[0] ? <button type="button" onClick={() => setReconOpen(true)}>Start reconciliation</button> : null}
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
            range: `${formatDate(period.startDate)} → ${formatDate(period.endDate)}`,
            status: labelFor(period.status),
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
      <SetupLedgerDrawer
        open={setupOpen}
        entityId={setupEntityId || entityId}
        entities={entities.filter((entity) => books[entity.id] === false && (!entityId || entity.id === entityId))}
        onClose={() => setSetupOpen(false)}
        onSaved={(initializedId) => {
          if (initializedId) {
            setBooks((current) => markLedgerInitialized(current, initializedId));
            setEntityId(initializedId);
          }
          void reload();
        }}
      />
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
      <MatchSuggestionDrawer open={Boolean(matchLine)} statementLineId={matchLine} onClose={() => setMatchLine("")} onSaved={reload} />
      <ManualMatchDrawer
        open={Boolean(manualLine)}
        bankAccountId={statementLines.find((line) => line.id === manualLine)?.bankAccountId ?? banks[0]?.id ?? ""}
        preferredStatementLineId={manualLine}
        onClose={() => setManualLine("")}
        onSaved={reload}
      />
      <CreateBankEntryDrawer
        open={Boolean(createLine)}
        statementLineId={createLine}
        bankAccountId={statementLines.find((line) => line.id === createLine)?.bankAccountId ?? banks[0]?.id ?? ""}
        entityId={entityId}
        onClose={() => setCreateLine("")}
        onSaved={(id) => navigate(`/ledger/entries/${id}`)}
      />
      <ReasonActionDrawer
        open={reconAction !== null}
        title={reconAction?.kind === "reopen" ? "Reopen reconciliation" : "Complete reconciliation"}
        confirmLabel={reconAction?.kind === "reopen" ? "Reopen" : "Complete"}
        requireReason={reconAction?.kind === "reopen"}
        onClose={() => setReconAction(null)}
        onConfirm={async (reason) => {
          if (!reconAction) return;
          try {
            if (reconAction.kind === "complete") {
              await api.postFinancial(`/api/v1/ledger/reconciliations/${reconAction.id}/complete`, {});
            } else {
              await api.postFinancial(`/api/v1/ledger/reconciliations/${reconAction.id}/reopen`, { reason });
            }
            setReconError("");
            await reload();
          } catch (err) {
            setReconError(err instanceof Error ? err.message : "The difference must be zero before this reconciliation can be completed.");
          }
        }}
      />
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
