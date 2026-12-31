import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { formatMoney } from "../../format";

export function CreateBankEntryDrawer({
  open, statementLineId, bankAccountId, entityId, onClose, onSaved,
}: { open: boolean; statementLineId: string; bankAccountId: string; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [accountId, setAccountId] = useState("");
  const [accounts, setAccounts] = useState<any[]>([]);
  const [statement, setStatement] = useState<any>(null);
  const [cashAccount, setCashAccount] = useState<any>(null);
  useEffect(() => {
    setStep(0); setStatement(null); setCashAccount(null);
    if (open && entityId && bankAccountId && statementLineId) {
      Promise.all([
        api.get<any>(`/api/v1/ledger/bank-accounts/${bankAccountId}`),
        api.get<Page<any>>(`/api/v1/ledger/bank-accounts/${bankAccountId}/statement-lines?limit=200`),
        api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`),
      ]).then(([bank, lines, page]) => {
        setAccounts(page.items);
        setAccountId(page.items.find((item) => item.code === "4000")?.id ?? page.items[0]?.id ?? "");
        setStatement(lines.items.find((item) => item.id === statementLineId) ?? null);
        setCashAccount(page.items.find((item) => item.id === bank.ledgerAccountId) ?? null);
      }).catch(() => { setAccounts([]); setStatement(null); setCashAccount(null); });
    }
  }, [bankAccountId, entityId, open, statementLineId]);
  const counter = accounts.find((account) => account.id === accountId);
  const amount = Number(statement?.amountCents ?? 0);
  const abs = Math.abs(amount);
  const inflow = amount > 0;
  const previewLines = [
    { account: cashAccount ? `${cashAccount.code} ${cashAccount.name}` : "Cash", debitCents: inflow ? abs : 0, creditCents: inflow ? 0 : abs },
    { account: counter ? `${counter.code} ${counter.name}` : "Counter account", debitCents: inflow ? 0 : abs, creditCents: inflow ? abs : 0 },
  ];
  return (
    <Drawer title="Create entry from bank line" open={open} onClose={onClose}>
      <Stepper steps={["Counter account", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Counter account
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => { if (accountId) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Post a bank-created entry and match it to this statement line.</p>
            <table>
              <thead><tr><th>Account</th><th>Debit</th><th>Credit</th></tr></thead>
              <tbody>
                {previewLines.map((line) => (
                  <tr key={line.account}>
                    <td>{line.account}</td>
                    <td className="num">{formatMoney(line.debitCents)}</td>
                    <td className="num">{formatMoney(line.creditCents)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/statement-lines/${statementLineId}/create-entry`, {
                counterAccountId: accountId,
              });
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
