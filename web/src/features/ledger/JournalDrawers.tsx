import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { formatMoney, moneyInputError, requireMoneyCents, tryParseCents } from "../../format";
import { MoneyField } from "../../components/MoneyField";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { ReviewLines, today } from "./workflowShared";

export function OpeningBalanceDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [code, setCode] = useState("1000");
  const [debit, setDebit] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => { setStep(0); setCode("1000"); setDebit("0"); setPreview(null); }, [entityId, open]);
  function payload() {
    return { holdingEntityId: entityId, asOfDate: today(), balances: [{ code, debitCents: requireMoneyCents(debit), creditCents: 0 }] };
  }
  return (
    <Drawer title="Opening balances" open={open} onClose={onClose}>
      <Stepper steps={["Balances", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Account code<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
            <MoneyField label="Debit" value={debit} onChange={setDebit} required />
            <button type="button" onClick={async () => {
              if (moneyInputError(debit)) return;
              setPreview(await api.post("/api/v1/ledger/opening-balances/preview", payload()));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/opening-balances", payload());
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function ManualEntryDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [debitAccount, setDebitAccount] = useState("");
  const [creditAccount, setCreditAccount] = useState("");
  const [amount, setAmount] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => {
    setStep(0); setAmount("0"); setPreview(null);
    if (open && entityId) {
      api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
        setAccounts(page.items);
        setDebitAccount(page.items[0]?.id ?? "");
        setCreditAccount(page.items[1]?.id ?? page.items[0]?.id ?? "");
      });
    }
  }, [entityId, open]);
  function payload() {
    return {
      holdingEntityId: entityId,
      postingDate: today(),
      memo: "Manual journal entry",
      lines: [
        { accountId: debitAccount, debitCents: requireMoneyCents(amount), creditCents: 0 },
        { accountId: creditAccount, debitCents: 0, creditCents: requireMoneyCents(amount) },
      ],
    };
  }
  return (
    <Drawer title="Manual journal entry" open={open} onClose={onClose}>
      <Stepper steps={["Lines", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Debit account
              <select value={debitAccount} onChange={(e) => setDebitAccount(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <label>Credit account
              <select value={creditAccount} onChange={(e) => setCreditAccount(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
            <button type="button" onClick={async () => {
              if (moneyInputError(amount)) return;
              setPreview(await api.post("/api/v1/ledger/entries/preview", payload()));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/entries", payload());
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function AdjustEntryDrawer({
  open, entryId, entityId, onClose, onSaved,
}: { open: boolean; entryId: string; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("0");
  const [postingDate, setPostingDate] = useState(today());
  const [accounts, setAccounts] = useState<any[]>([]);
  const [debitAccount, setDebitAccount] = useState("");
  const [creditAccount, setCreditAccount] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    setStep(0); setReason(""); setAmount("0"); setPostingDate(today()); setError("");
    if (open && entityId) {
      api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
        setAccounts(page.items);
        setDebitAccount(page.items[0]?.id ?? "");
        setCreditAccount(page.items[1]?.id ?? page.items[0]?.id ?? "");
      });
    }
  }, [entryId, entityId, open]);
  const debit = accounts.find((account) => account.id === debitAccount);
  const credit = accounts.find((account) => account.id === creditAccount);
  return (
    <Drawer title="Adjust journal entry" open={open} onClose={onClose}>
      <Stepper steps={["Adjustment", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label>Debit account
              <select value={debitAccount} onChange={(e) => setDebitAccount(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <label>Credit account
              <select value={creditAccount} onChange={(e) => setCreditAccount(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
            <label>Posting date<input type="date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} /></label>
            <button type="button" onClick={() => { if (reason.trim() && debitAccount && creditAccount && postingDate && !moneyInputError(amount)) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Reason: {reason}</p>
            <p>Posting date: {postingDate}</p>
            <p>Debit {debit?.code} {debit?.name}: {formatMoney(tryParseCents(amount || "0"))}</p>
            <p>Credit {credit?.code} {credit?.name}: {formatMoney(tryParseCents(amount || "0"))}</p>
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/entries/${entryId}/adjust`, {
                  reason, postingDate,
                  lines: [
                    { accountId: debitAccount, debitCents: requireMoneyCents(amount), creditCents: 0 },
                    { accountId: creditAccount, debitCents: 0, creditCents: requireMoneyCents(amount) },
                  ],
                });
                onSaved(created.id); onClose();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Adjustment failed");
              }
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function ReverseEntryDrawer({
  open, defaultDate, onClose, onConfirm,
}: { open: boolean; defaultDate: string; onClose: () => void; onConfirm: (reason: string, postingDate: string) => Promise<void> }) {
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState("");
  const [postingDate, setPostingDate] = useState(defaultDate || today());
  useEffect(() => { setStep(0); setReason(""); setPostingDate(defaultDate || today()); }, [open, defaultDate]);
  return (
    <Drawer title="Reverse journal entry" open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label>Posting date<input type="date" value={postingDate} onChange={(e) => setPostingDate(e.target.value)} /></label>
            <button type="button" onClick={() => { if (reason.trim() && postingDate) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Reason: {reason}</p>
            <p>Posting date: {postingDate}</p>
            <button className="primary" type="button" onClick={async () => { await onConfirm(reason, postingDate); onClose(); }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function RenameAccountDrawer({
  open, accountId, currentName, onClose, onSaved,
}: { open: boolean; accountId: string; currentName: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState(currentName);
  useEffect(() => { setStep(0); setName(currentName); }, [open, currentName]);
  return (
    <Drawer title="Rename account" open={open} onClose={onClose}>
      <Stepper steps={["Name", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Account name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <button type="button" onClick={() => { if (name.trim()) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Rename this account to {name}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.patch(`/api/v1/ledger/accounts/${accountId}`, { name });
              onSaved(); onClose();
            }}>Save</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function DeactivateAccountDrawer({
  open, accountId, accountLabel, onClose, onSaved,
}: { open: boolean; accountId: string; accountLabel: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  useEffect(() => { setStep(0); }, [open, accountId]);
  return (
    <Drawer title="Deactivate account" open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <p>Deactivate {accountLabel}. Inactive accounts cannot receive new postings.</p>
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Confirm deactivation of {accountLabel}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.patch(`/api/v1/ledger/accounts/${accountId}`, { isActive: false });
              onSaved(); onClose();
            }}>Save</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function ReasonActionDrawer({
  open, title, confirmLabel, requireReason, onClose, onConfirm,
}: {
  open: boolean;
  title: string;
  confirmLabel: string;
  requireReason?: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [step, setStep] = useState(0);
  const [reason, setReason] = useState("");
  useEffect(() => { setStep(0); setReason(""); }, [open, title]);
  return (
    <Drawer title={title} open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            {requireReason !== false ? <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label> : <p>Review this action before posting.</p>}
            <button type="button" onClick={() => { if (requireReason === false || reason.trim()) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>{reason ? `Reason: ${reason}` : "Confirm this posting."}</p>
            <button className="primary" type="button" onClick={async () => { await onConfirm(reason); onClose(); }}>{confirmLabel}</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
