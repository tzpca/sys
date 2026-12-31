import { Link } from "react-router-dom";
import { api } from "../../api/client";
import { DataTable } from "../../components/DataTable";
import { formatMoney } from "../../format";

export function ReportsPanel({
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
                code: account.accountId
                  ? <Link to={`/ledger/accounts/${account.accountId}`}>{account.code} {account.name}</Link>
                  : `${account.code} ${account.name}`,
                debit: formatMoney(account.debitCents, currency),
                credit: formatMoney(account.creditCents, currency),
              }))}
            />
          ) : null}
          {totals.accounts ? totals.accounts.map((account: any) => (
            <div key={account.accountId ?? account.code} className="stack">
              {(account.entryIds ?? []).map((id: string) => (
                <div key={id}><Link to={`/ledger/entries/${id}`}>{account.code} journal entry</Link></div>
              ))}
            </div>
          )) : null}
          {(totals.entryIds ?? []).map((id: string) => <div key={id}><Link to={`/ledger/entries/${id}`}>Journal entry</Link></div>)}
        </div>
      )) : (!report?.items ? <p>Select a report to view derived totals.</p> : null)}
    </div>
  );
}
