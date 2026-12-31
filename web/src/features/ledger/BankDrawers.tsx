import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";
import { ReviewLines, today } from "./workflowShared";
import { centsToInput, formatDate, formatMoney, moneyInputError, requireMoneyCents } from "../../format";
import { MoneyField } from "../../components/MoneyField";

export function PayBillDrawer({
  open, expense, onClose, onSaved,
}: { open: boolean; expense: any; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => { setStep(0); setAmount(centsToInput(expense?.openCents ?? 0)); setPreview(null); }, [expense?.id, open]);
  return (
    <Drawer title="Pay bill" open={open} onClose={onClose}>
      <Stepper steps={["Payment", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
            <button type="button" onClick={async () => {
              if (moneyInputError(amount)) return;
              setPreview(await api.post(`/api/v1/ledger/expenses/${expense.id}/payments/preview`, { amountCents: requireMoneyCents(amount) }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial(`/api/v1/ledger/expenses/${expense.id}/payments`, {
                amountCents: requireMoneyCents(amount), paymentDate: today(), method: "bank_transfer",
              });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function BankAccountDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [last4, setLast4] = useState("");
  const [accountId, setAccountId] = useState("");
  const [accounts, setAccounts] = useState<any[]>([]);
  useEffect(() => {
    setStep(0); setName(""); setLast4("");
    if (open && entityId) {
      api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
        const cash = page.items.filter((item) => item.classification === "cash");
        setAccounts(cash);
        setAccountId(cash[0]?.id ?? "");
      });
    }
  }, [entityId, open]);
  return (
    <Drawer title="Add bank account" open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Display name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
            <label>Last 4 digits<input value={last4} onChange={(e) => setLast4(e.target.value)} /></label>
            <label>Cash account
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => { if (name.trim()) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Create bank account {name}{last4 ? ` ending ${last4}` : ""}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/bank-accounts", {
                holdingEntityId: entityId, name, ledgerAccountId: accountId, last4: last4 || null,
              });
              onSaved(); onClose();
            }}>Save</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function CsvImportDrawer({
  open, bankAccountId, onClose, onSaved,
}: { open: boolean; bankAccountId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => { setStep(0); setCsv(""); setPreview(null); }, [bankAccountId, open]);
  const mapping = { date: "date", description: "description", amount: "amount", reference: "reference" };
  return (
    <Drawer title="Import bank CSV" open={open} onClose={onClose}>
      <Stepper steps={["CSV", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>CSV content<textarea value={csv} onChange={(e) => setCsv(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post(`/api/v1/ledger/bank-accounts/${bankAccountId}/imports/preview`, { csvText: csv, mapping }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>{preview?.rows?.length ?? 0} rows previewed. Duplicates and invalid rows will be skipped.</p>
            <ul>{preview?.rows?.map((row: any) => (
              <li key={row.rowNumber}>{formatDate(row.postedDate)} {row.description} {formatMoney(row.amountCents, row.currency)} {row.duplicate ? "(duplicate)" : ""} {row.errors?.join(", ")}</li>
            ))}</ul>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial(`/api/v1/ledger/bank-accounts/${bankAccountId}/imports`, { csvText: csv, mapping });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function MatchSuggestionDrawer({
  open, statementLineId, onClose, onSaved,
}: { open: boolean; statementLineId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [items, setItems] = useState<any[]>([]);
  const [journalLineId, setJournalLineId] = useState("");
  useEffect(() => {
    setStep(0); setJournalLineId("");
    if (open && statementLineId) {
      api.get<{ items: any[] }>(`/api/v1/ledger/statement-lines/${statementLineId}/suggestions`).then((result) => {
        setItems(result.items);
        setJournalLineId(result.items[0]?.journalLineId ?? "");
      }).catch(() => setItems([]));
    }
  }, [statementLineId, open]);
  return (
    <Drawer title="Confirm suggested match" open={open} onClose={onClose}>
      <Stepper steps={["Suggestion", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Suggested journal line
              <select value={journalLineId} onChange={(e) => setJournalLineId(e.target.value)}>
                {items.map((item) => <option key={item.journalLineId} value={item.journalLineId}>{item.entryNumber} {formatMoney(item.amountCents, item.currency)}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => { if (journalLineId) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Confirm match of statement line to journal line {journalLineId}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/matches", { statementLineIds: [statementLineId], journalLineIds: [journalLineId] });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function CreateReconciliationDrawer({
  open, banks, onClose, onSaved,
}: { open: boolean; banks: any[]; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [bankAccountId, setBankAccountId] = useState("");
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState(today());
  const [opening, setOpening] = useState("0");
  const [closing, setClosing] = useState("0");
  useEffect(() => {
    setStep(0); setStart(today()); setEnd(today()); setOpening("0"); setClosing("0");
    setBankAccountId(banks[0]?.id ?? "");
  }, [open, banks]);
  return (
    <Drawer title="Create reconciliation" open={open} onClose={onClose}>
      <Stepper steps={["Statement", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Bank account
              <select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
                {banks.map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
              </select>
            </label>
            <label>Statement start<input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label>Statement end<input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
            <MoneyField label="Opening balance" value={opening} onChange={setOpening} required />
            <MoneyField label="Closing balance" value={closing} onChange={setClosing} required />
            <button type="button" onClick={() => { if (bankAccountId && !moneyInputError(opening) && !moneyInputError(closing)) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Open reconciliation {start} to {end}. Opening {opening}, closing {closing}.</p>
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/reconciliations", {
                bankAccountId, statementStart: start, statementEnd: end,
                openingBalanceCents: requireMoneyCents(opening), closingBalanceCents: requireMoneyCents(closing),
              });
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function ManualMatchDrawer({
  open, reconciliationId, bankAccountId, outstanding, preferredStatementLineId, onClose, onSaved,
}: {
  open: boolean;
  reconciliationId?: string;
  bankAccountId: string;
  outstanding?: any[];
  preferredStatementLineId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [step, setStep] = useState(0);
  const [lines, setLines] = useState<any[]>([]);
  const [journalLines, setJournalLines] = useState<any[]>(outstanding ?? []);
  const [statementLineId, setStatementLineId] = useState("");
  const [journalLineId, setJournalLineId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    setStep(0); setError("");
    if (open && bankAccountId) {
      api.get<Page<any>>(`/api/v1/ledger/bank-accounts/${bankAccountId}/statement-lines?limit=200`).then((page) => {
        const unmatched = page.items.filter((item) => item.status === "unmatched");
        setLines(unmatched);
        setStatementLineId(preferredStatementLineId || unmatched[0]?.id || "");
      });
      const applyJournal = (items: any[]) => {
        setJournalLines(items);
        setJournalLineId(items[0]?.journalLineId ?? "");
      };
      if (outstanding?.length) applyJournal(outstanding);
      else {
        api.get<{ items: any[] }>(`/api/v1/ledger/bank-accounts/${bankAccountId}/journal-lines`).then((page) => applyJournal(page.items)).catch(() => applyJournal([]));
      }
    }
  }, [open, bankAccountId, outstanding, preferredStatementLineId]);
  const statement = lines.find((line) => line.id === statementLineId);
  const journal = journalLines.find((item) => item.journalLineId === journalLineId);
  useEffect(() => {
    if (!statement || journalLines.length === 0) return;
    const match = journalLines.find((item) => Number(item.amountCents) === Number(statement.amountCents));
    if (match) setJournalLineId(match.journalLineId);
  }, [statement?.id, statement?.amountCents, journalLines]);
  return (
    <Drawer title="Manual match" open={open} onClose={onClose}>
      <Stepper steps={["Select lines", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Statement line
              <select value={statementLineId} onChange={(e) => setStatementLineId(e.target.value)}>
                {lines.map((line) => <option key={line.id} value={line.id}>{formatDate(line.postedDate)} {line.description} {formatMoney(line.amountCents, line.currency)}</option>)}
              </select>
            </label>
            <label>Journal line
              <select value={journalLineId} onChange={(e) => setJournalLineId(e.target.value)}>
                {journalLines.map((item) => <option key={item.journalLineId} value={item.journalLineId}>{item.entryNumber} {formatDate(item.postingDate)} {formatMoney(item.amountCents, item.currency)}</option>)}
              </select>
            </label>
            <button type="button" onClick={() => { if (statementLineId && journalLineId) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Match {formatDate(statement?.postedDate)} {statement?.description} {formatMoney(statement?.amountCents, statement?.currency)} to {journal?.entryNumber} {formatMoney(journal?.amountCents, journal?.currency)}.</p>
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                await api.postFinancial("/api/v1/ledger/matches", {
                  statementLineIds: [statementLineId],
                  journalLineIds: [journalLineId],
                  ...(reconciliationId ? { reconciliationId } : {}),
                });
                onSaved(); onClose();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Match failed");
              }
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function CreatePeriodDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [start, setStart] = useState(today());
  const [end, setEnd] = useState(today());
  useEffect(() => { setStep(0); setStart(today()); setEnd(today()); }, [entityId, open]);
  return (
    <Drawer title="Create accounting period" open={open} onClose={onClose}>
      <Stepper steps={["Dates", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Start date<input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label>End date<input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Create open period {start} to {end}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/periods", { holdingEntityId: entityId, startDate: start, endDate: end });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
