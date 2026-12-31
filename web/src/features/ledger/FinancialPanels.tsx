import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Page } from "../../api/client";
import { formatDate, formatMoney, labelFor } from "../../format";
import { EmptyState, ErrorState } from "../../components/LoadState";

export function EntityLedgerPanel({ entityId }: { entityId: string }) {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [periods, setPeriods] = useState<any[]>([]);
  useEffect(() => {
    api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => setAccounts(page.items)).catch(() => setAccounts([]));
    api.get<Page<any>>(`/api/v1/ledger/periods?holdingEntityId=${entityId}&limit=200`).then((page) => setPeriods(page.items)).catch(() => setPeriods([]));
  }, [entityId]);
  return (
    <div className="stack">
      <h2>Accounts</h2>
      <ul>{accounts.map((account) => (
        <li key={account.id}><Link to={`/ledger/accounts/${account.id}`}>{account.code} {account.name}</Link> · {account.isActive ? "Active" : "Inactive"}</li>
      ))}</ul>
      <h2>Periods</h2>
      <ul>{periods.map((period) => (
        <li key={period.id}>{formatDate(period.startDate)} → {formatDate(period.endDate)} · {labelFor(period.status)}</li>
      ))}</ul>
    </div>
  );
}

export function AssetFinancialsPanel({ assetId, summary }: { assetId: string; summary?: any }) {
  const [charges, setCharges] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setError(null);
    try {
      const chargePage = await api.get<Page<any>>(`/api/v1/ledger/charges?assetId=${assetId}&limit=200`);
      const expensePage = await api.get<Page<any>>(`/api/v1/ledger/expenses?assetId=${assetId}&limit=200`);
      setCharges(chargePage.items);
      setExpenses(expensePage.items);
      const agreementIds = [...(summary?.agreements?.current ?? []), ...(summary?.agreements?.historical ?? [])].map((item: any) => item.id);
      const pages = await Promise.all(agreementIds.map((id: string) => api.get<Page<any>>(`/api/v1/ledger/payments?agreementId=${id}&limit=200`)));
      const seen = new Set<string>();
      setPayments(pages.flatMap((page) => page.items).filter((payment) => {
        if (seen.has(payment.id)) return false;
        seen.add(payment.id);
        return true;
      }));
    } catch {
      setError("financials");
    }
  }
  useEffect(() => { void load(); }, [assetId, summary]);
  if (error) return <ErrorState section="financials" onRetry={() => void load()} />;
  return (
    <div className="stack">
      {summary?.financials ? Object.entries(summary.financials).map(([currency, bucket]: any) => (
        <div key={currency} className="kpis">
          <div className="kpi"><div className="muted">Charges</div><strong>{formatMoney(bucket.chargesCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">Collections</div><strong>{formatMoney(bucket.collectionsCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">Outstanding</div><strong>{formatMoney(bucket.outstandingCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">Expenses</div><strong>{formatMoney(bucket.expensesCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">NOI</div><strong>{formatMoney(bucket.noiCents, currency)}</strong></div>
        </div>
      )) : null}
      <h2>Charges</h2>
      {charges.length === 0 ? <EmptyState>No charges recorded for this property.</EmptyState> : (
      <ul>{charges.map((charge) => (
        <li key={charge.id}><Link to={`/ledger/charges/${charge.id}`}>{labelFor(charge.chargeType)}</Link> {formatMoney(charge.amountCents, charge.currency)} · {labelFor(charge.status)}</li>
      ))}</ul>
      )}
      <h2>Collections</h2>
      {payments.length === 0 ? <EmptyState>No collections recorded for this property.</EmptyState> : (
      <ul>{payments.map((payment) => (
        <li key={payment.id}><Link to={`/ledger/payments/${payment.id}`}>{formatDate(payment.paymentDate)}</Link> {formatMoney(payment.amountCents, payment.currency)}</li>
      ))}</ul>
      )}
      <h2>Expenses</h2>
      {expenses.length === 0 ? <EmptyState>No expenses recorded for this property.</EmptyState> : (
      <ul>{expenses.map((expense) => (
        <li key={expense.id}><Link to={`/ledger/expenses/${expense.id}`}>{formatDate(expense.expenseDate)}</Link> {formatMoney(expense.amountCents, expense.currency)}</li>
      ))}</ul>
      )}
    </div>
  );
}

export function SpaceFinancialsPanel({ spaceId, summary }: { spaceId: string; summary?: any }) {
  const [expenses, setExpenses] = useState<any[]>([]);
  const [charges, setCharges] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setError(null);
    try {
      const related: string[] = summary?.relatedSpaceIds ?? [spaceId];
      const expensePages = await Promise.all(related.map((id) => api.get<Page<any>>(`/api/v1/ledger/expenses?spaceId=${id}&limit=200`)));
      const seenExpenses = new Set<string>();
      setExpenses(expensePages.flatMap((page) => page.items).filter((expense) => {
        if (seenExpenses.has(expense.id)) return false;
        seenExpenses.add(expense.id);
        return true;
      }));
      setCharges((await api.get<Page<any>>(`/api/v1/ledger/charges?spaceId=${spaceId}&limit=200`)).items);
      const agreementIds = [...(summary?.agreements?.current ?? []), ...(summary?.agreements?.historical ?? [])].map((item: any) => item.id);
      const paymentPages = await Promise.all(agreementIds.map((id: string) => api.get<Page<any>>(`/api/v1/ledger/payments?agreementId=${id}&limit=200`)));
      const seenPayments = new Set<string>();
      setPayments(paymentPages.flatMap((page) => page.items).filter((payment) => {
        if (seenPayments.has(payment.id)) return false;
        seenPayments.add(payment.id);
        return true;
      }));
    } catch {
      setError("financials");
    }
  }
  useEffect(() => { void load(); }, [spaceId, summary]);
  if (error) return <ErrorState section="financials" onRetry={() => void load()} />;
  return (
    <div className="stack">
      {summary?.includesDescendants ? <p>Includes sub-spaces</p> : null}
      {summary?.financials ? Object.entries(summary.financials).map(([currency, bucket]: any) => (
        <div key={currency} className="kpis">
          <div className="kpi"><div className="muted">Charges</div><strong>{formatMoney(bucket.chargesCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">Collections</div><strong>{formatMoney(bucket.collectionsCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">Outstanding</div><strong>{formatMoney(bucket.outstandingCents, currency)}</strong></div>
          <div className="kpi"><div className="muted">Expenses</div><strong>{formatMoney(bucket.expensesCents, currency)}</strong></div>
        </div>
      )) : null}
      <h2>Charges</h2>
      {charges.length === 0 ? <EmptyState>No charges recorded for this space.</EmptyState> : (
        <ul>{charges.map((charge) => (
          <li key={charge.id}><Link to={`/ledger/charges/${charge.id}`}>{labelFor(charge.chargeType)}</Link> {formatMoney(charge.amountCents, charge.currency)}</li>
        ))}</ul>
      )}
      <h2>Collections</h2>
      {payments.length === 0 ? <EmptyState>No collections recorded for this space.</EmptyState> : (
        <ul>{payments.map((payment) => (
          <li key={payment.id}><Link to={`/ledger/payments/${payment.id}`}>{formatDate(payment.paymentDate)}</Link> {formatMoney(payment.amountCents, payment.currency)}</li>
        ))}</ul>
      )}
      <h2>Expenses</h2>
      {expenses.length === 0 ? <EmptyState>No expenses recorded for this space.</EmptyState> : (
      <ul>{expenses.map((expense) => (
        <li key={expense.id}><Link to={`/ledger/expenses/${expense.id}`}>{formatDate(expense.expenseDate)}</Link> {formatMoney(expense.amountCents, expense.currency)}</li>
      ))}</ul>
      )}
    </div>
  );
}

export function PartyFinancialsPanel({ partyId, summary }: { partyId: string; summary?: any }) {
  const [statement, setStatement] = useState<any>(null);
  const [payments, setPayments] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setError(null);
    try {
      setStatement(await api.get(`/api/v1/ledger/statements?partyId=${partyId}`));
      setPayments((await api.get<Page<any>>(`/api/v1/ledger/payments?partyId=${partyId}&limit=200`)).items);
    } catch {
      setError("financials");
    }
  }
  useEffect(() => { void load(); }, [partyId]);
  if (error) return <ErrorState section="financials" onRetry={() => void load()} />;
  return (
    <div className="stack">
      <h2>Statements</h2>
      <ul>{statement?.items?.map((item: any) => (
        <li key={item.agreementId}><Link to={`/agreements/${item.agreementId}`}>{item.agreementCode ?? item.code ?? "Agreement"}</Link> closing {formatMoney(item.closingBalanceCents, item.currency)}</li>
      ))}</ul>
      <h2>Payments</h2>
      <ul>{payments.map((payment) => (
        <li key={payment.id}><Link to={`/ledger/payments/${payment.id}`}>{formatDate(payment.paymentDate)}</Link> {formatMoney(payment.amountCents, payment.currency)}</li>
      ))}</ul>
      {(summary?.expenses ?? []).length ? (
        <>
          <h2>Vendor expenses</h2>
          <ul>{summary.expenses.map((expense: any) => (
            <li key={expense.id}><Link to={`/ledger/expenses/${expense.id}`}>{formatDate(expense.expenseDate)}</Link> {formatMoney(expense.amountCents, expense.currency)}</li>
          ))}</ul>
        </>
      ) : null}
      {(summary?.openWorkOrders ?? []).length ? (
        <>
          <h2>Open work orders</h2>
          <ul>{summary.openWorkOrders.map((item: any) => (
            <li key={item.id}><Link to={`/operations/work-orders/${item.id}`}>{item.number} {item.title}</Link></li>
          ))}</ul>
        </>
      ) : null}
    </div>
  );
}

export function AgreementReceivablesPanel({ agreementId, currency }: { agreementId: string; currency?: string }) {
  const [statement, setStatement] = useState<any>(null);
  const [agreementCurrency, setAgreementCurrency] = useState(currency ?? "");
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setError(null);
    try {
      setStatement(await api.get(`/api/v1/ledger/statements?agreementId=${agreementId}`));
      if (currency) setAgreementCurrency(currency);
      else {
        const agreement = await api.get<any>(`/api/v1/agreements/${agreementId}`);
        setAgreementCurrency(agreement.currentVersion?.currency ?? agreement.currency ?? "");
      }
    } catch {
      setError("receivables");
    }
  }
  useEffect(() => { void load(); }, [agreementId, currency]);
  if (error) return <ErrorState section="receivables" onRetry={() => void load()} />;
  const item = statement?.items?.[0];
  const moneyCurrency = agreementCurrency || undefined;
  return (
    <div className="stack">
      <p>Outstanding {formatMoney(item?.outstandingCents ?? 0, moneyCurrency)} · unapplied credit {formatMoney(item?.unappliedCreditCents ?? 0, moneyCurrency)}</p>
      <ul>{item?.lines?.map((line: any) => {
        const href = line.kind === "charge" || line.kind === "deposit_required"
          ? `/ledger/charges/${line.id}`
          : line.kind === "payment"
            ? `/ledger/payments/${line.id}`
            : line.journalEntryId
              ? `/ledger/entries/${line.journalEntryId}`
              : null;
        return (
          <li key={`${line.kind}-${line.id}`}>
            {href ? <Link to={href}>{labelFor(line.kind)}</Link> : labelFor(line.kind)} {formatDate(line.date)} {formatMoney(line.amountCents, moneyCurrency)}
          </li>
        );
      })}</ul>
    </div>
  );
}

export function AgreementDepositsPanel({ agreementId }: { agreementId: string }) {
  const [deposits, setDeposits] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  async function load() {
    setError(null);
    try {
      setDeposits(await api.get(`/api/v1/ledger/deposits?agreementId=${agreementId}`));
    } catch {
      setError("deposits");
    }
  }
  useEffect(() => { void load(); }, [agreementId]);
  if (error) return <ErrorState section="deposits" onRetry={() => void load()} />;
  return (
    <div className="stack">
      <p>Required {formatMoney(deposits?.requiredCents ?? 0, deposits?.currency)} · held {formatMoney(deposits?.heldCents ?? 0, deposits?.currency)}</p>
      <ul>{deposits?.history?.map((event: any) => (
        <li key={event.id}>{labelFor(event.eventType)} {formatMoney(event.amountCents, event.currency)} {event.reason ?? ""}</li>
      ))}</ul>
    </div>
  );
}
