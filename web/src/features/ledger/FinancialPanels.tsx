import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type Page } from "../../api/client";
import { formatMoney } from "../../format";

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
        <li key={account.id}><Link to={`/ledger/accounts/${account.id}`}>{account.code} {account.name}</Link> · {account.isActive ? "active" : "inactive"}</li>
      ))}</ul>
      <h2>Periods</h2>
      <ul>{periods.map((period) => (
        <li key={period.id}>{period.startDate} → {period.endDate} · {period.status}</li>
      ))}</ul>
    </div>
  );
}

export function AssetFinancialsPanel({ assetId }: { assetId: string }) {
  const [charges, setCharges] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  useEffect(() => {
    api.get<Page<any>>(`/api/v1/ledger/charges?assetId=${assetId}&limit=200`).then((page) => setCharges(page.items)).catch(() => setCharges([]));
    api.get<Page<any>>(`/api/v1/ledger/expenses?assetId=${assetId}&limit=200`).then((page) => setExpenses(page.items)).catch(() => setExpenses([]));
  }, [assetId]);
  return (
    <div className="stack">
      <h2>Charges</h2>
      <ul>{charges.map((charge) => (
        <li key={charge.id}><Link to={`/ledger/charges/${charge.id}`}>{charge.chargeType}</Link> {formatMoney(charge.amountCents, charge.currency)} · {charge.status}</li>
      ))}</ul>
      <h2>Expenses</h2>
      <ul>{expenses.map((expense) => (
        <li key={expense.id}><Link to={`/ledger/expenses/${expense.id}`}>{expense.expenseDate}</Link> {formatMoney(expense.amountCents, expense.currency)}</li>
      ))}</ul>
    </div>
  );
}

export function SpaceFinancialsPanel({ spaceId }: { spaceId: string }) {
  const [expenses, setExpenses] = useState<any[]>([]);
  useEffect(() => {
    api.get<Page<any>>(`/api/v1/ledger/expenses?spaceId=${spaceId}&limit=200`).then((page) => setExpenses(page.items)).catch(() => setExpenses([]));
  }, [spaceId]);
  return (
    <div className="stack">
      <h2>Expenses</h2>
      <ul>{expenses.map((expense) => (
        <li key={expense.id}><Link to={`/ledger/expenses/${expense.id}`}>{expense.expenseDate}</Link> {formatMoney(expense.amountCents, expense.currency)}</li>
      ))}</ul>
    </div>
  );
}

export function PartyFinancialsPanel({ partyId }: { partyId: string }) {
  const [statement, setStatement] = useState<any>(null);
  const [payments, setPayments] = useState<any[]>([]);
  useEffect(() => {
    api.get(`/api/v1/ledger/statements?partyId=${partyId}`).then(setStatement).catch(() => setStatement(null));
    api.get<Page<any>>(`/api/v1/ledger/payments?partyId=${partyId}&limit=200`).then((page) => setPayments(page.items)).catch(() => setPayments([]));
  }, [partyId]);
  return (
    <div className="stack">
      <h2>Statements</h2>
      <ul>{statement?.items?.map((item: any) => (
        <li key={item.agreementId}><Link to={`/agreements/${item.agreementId}`}>{item.agreementId}</Link> closing {item.closingBalanceCents}</li>
      ))}</ul>
      <h2>Payments</h2>
      <ul>{payments.map((payment) => (
        <li key={payment.id}><Link to={`/ledger/payments/${payment.id}`}>{payment.paymentDate}</Link> {formatMoney(payment.amountCents, payment.currency)}</li>
      ))}</ul>
    </div>
  );
}

export function AgreementReceivablesPanel({ agreementId, currency }: { agreementId: string; currency?: string }) {
  const [statement, setStatement] = useState<any>(null);
  const [agreementCurrency, setAgreementCurrency] = useState(currency ?? "");
  useEffect(() => {
    api.get(`/api/v1/ledger/statements?agreementId=${agreementId}`).then(setStatement).catch(() => setStatement(null));
    if (currency) setAgreementCurrency(currency);
    else {
      api.get<any>(`/api/v1/agreements/${agreementId}`).then((agreement) => {
        setAgreementCurrency(agreement.currentVersion?.currency ?? agreement.currency ?? "");
      }).catch(() => setAgreementCurrency(""));
    }
  }, [agreementId, currency]);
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
            {href ? <Link to={href}>{line.kind}</Link> : line.kind} {line.date} {formatMoney(line.amountCents, moneyCurrency)}
          </li>
        );
      })}</ul>
    </div>
  );
}

export function AgreementDepositsPanel({ agreementId }: { agreementId: string }) {
  const [deposits, setDeposits] = useState<any>(null);
  useEffect(() => {
    api.get(`/api/v1/ledger/deposits?agreementId=${agreementId}`).then(setDeposits).catch(() => setDeposits(null));
  }, [agreementId]);
  return (
    <div className="stack">
      <p>Required {deposits?.requiredCents ?? 0} · held {deposits?.heldCents ?? 0}</p>
      <ul>{deposits?.history?.map((event: any) => (
        <li key={event.id}>{event.eventType} {event.amountCents} {event.reason ?? ""}</li>
      ))}</ul>
    </div>
  );
}
