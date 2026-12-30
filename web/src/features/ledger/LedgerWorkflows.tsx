import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function ReviewLines({ lines }: { lines?: Array<{ accountCode?: string; accountId?: string; debitCents: number; creditCents: number }> }) {
  return (
    <ul>{lines?.map((line, index) => (
      <li key={index}>{line.accountCode ?? line.accountId}: debit {line.debitCents} / credit {line.creditCents}</li>
    ))}</ul>
  );
}

export function SetupLedgerDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: () => void }) {
  const [periodStart, setPeriodStart] = useState(today());
  const [review, setReview] = useState(false);
  useEffect(() => { setPeriodStart(today()); setReview(false); }, [entityId, open]);
  return (
    <Drawer title="Set up ledger" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          <label>First period start<input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} /></label>
          <button type="button" onClick={() => setReview(true)}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create the ledger book and first open period starting {periodStart}.</p>
          <button className="primary" type="button" onClick={async () => {
            await api.postFinancial("/api/v1/ledger/books", { holdingEntityId: entityId, periodStart });
            onSaved(); onClose();
          }}>Save</button>
        </div>
      )}
    </Drawer>
  );
}

export function PostChargeDrawer({
  open, agreementId, onClose, onSaved,
}: { open: boolean; agreementId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [chargeType, setChargeType] = useState("rent");
  const [serviceStart, setServiceStart] = useState(today());
  const [serviceEnd, setServiceEnd] = useState(today());
  const [dueDate, setDueDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => {
    setStep(0); setChargeType("rent"); setServiceStart(today()); setServiceEnd(today()); setDueDate(today());
    setAmount(""); setReason(""); setPreview(null);
  }, [agreementId, open]);
  return (
    <Drawer title="Post Charge" open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Charge type
              <select value={chargeType} onChange={(e) => setChargeType(e.target.value)}>
                {["rent", "parking", "storage", "late_fee", "other", "deposit_due"].map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Service start<input type="date" value={serviceStart} onChange={(e) => setServiceStart(e.target.value)} /></label>
            <label>Service end<input type="date" value={serviceEnd} onChange={(e) => setServiceEnd(e.target.value)} /></label>
            <label>Due date<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
            <label>Amount override (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label>Override reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              const body: any = { agreementId, chargeType, serviceStart, serviceEnd, dueDate };
              if (amount) body.amountCents = Number(amount);
              if (reason) body.overrideReason = reason;
              setPreview(await api.post("/api/v1/ledger/charges/preview", body));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Amount {preview?.amountCents} cents{preview?.cpiRateMissing ? " (CPI rate missing)" : ""}.</p>
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const body: any = { agreementId, chargeType, serviceStart, serviceEnd, dueDate };
              if (amount) body.amountCents = Number(amount);
              if (reason) body.overrideReason = reason;
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/charges", body);
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function LogPaymentDrawer({
  open, agreementId, partyId, onClose, onSaved,
}: { open: boolean; agreementId: string; partyId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("0");
  const [date, setDate] = useState(today());
  const [method, setMethod] = useState("cheque");
  const [reference, setReference] = useState("");
  const [chargeId, setChargeId] = useState("");
  const [alloc, setAlloc] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => {
    setStep(0); setAmount("0"); setDate(today()); setMethod("cheque"); setReference(""); setChargeId(""); setAlloc("0"); setPreview(null);
  }, [agreementId, partyId, open]);
  return (
    <Drawer title="Log Payment" open={open} onClose={onClose}>
      <Stepper steps={["Payment", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label>Method
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                {["cheque", "cash", "e_transfer", "bank_transfer", "card", "other"].map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Reference / cheque number<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>
            <label>Allocate to charge id<input value={chargeId} onChange={(e) => setChargeId(e.target.value)} /></label>
            <label>Allocation (cents)<input value={alloc} onChange={(e) => setAlloc(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              const allocations = chargeId && Number(alloc) > 0 ? [{ chargeId, amountCents: Number(alloc) }] : [];
              setPreview(await api.post("/api/v1/ledger/payments/preview", {
                partyId, agreementId, amountCents: Number(amount), paymentDate: date, method, reference, allocations,
              }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const allocations = chargeId && Number(alloc) > 0 ? [{ chargeId, amountCents: Number(alloc) }] : [];
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/payments", {
                partyId, agreementId, amountCents: Number(amount), paymentDate: date, method, reference, allocations,
              });
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function RecordExpenseDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState("0");
  const [date, setDate] = useState(today());
  const [paidNow, setPaidNow] = useState(true);
  const [dueDate, setDueDate] = useState(today());
  const [accounts, setAccounts] = useState<any[]>([]);
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => {
    setStep(0); setAmount("0"); setDate(today()); setPaidNow(true); setPreview(null);
    if (open && entityId) {
      api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
        const expense = page.items.filter((item) => item.type === "expense");
        setAccounts(expense);
        setAccountId(expense[0]?.id ?? "");
      }).catch(() => setAccounts([]));
    }
  }, [entityId, open]);
  return (
    <Drawer title="Record Expense" open={open} onClose={onClose}>
      <Stepper steps={["Expense", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Expense account
              <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
              </select>
            </label>
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label>Paid now
              <select value={paidNow ? "yes" : "no"} onChange={(e) => setPaidNow(e.target.value === "yes")}>
                <option value="yes">Paid now</option>
                <option value="no">Unpaid bill</option>
              </select>
            </label>
            {!paidNow ? <label>Due date<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label> : null}
            <button type="button" onClick={async () => {
              setPreview(await api.post("/api/v1/ledger/expenses/preview", {
                holdingEntityId: entityId, accountId, amountCents: Number(amount), expenseDate: date, paidNow, dueDate,
              }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/expenses", {
                holdingEntityId: entityId, accountId, amountCents: Number(amount), expenseDate: date, paidNow, dueDate,
              });
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function SettlementDrawer({
  open, agreementId, onClose, onSaved,
}: { open: boolean; agreementId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [refund, setRefund] = useState("0");
  const [deduction, setDeduction] = useState("0");
  const [reason, setReason] = useState("");
  const [chargeId, setChargeId] = useState("");
  const [applyCents, setApplyCents] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => {
    setStep(0); setRefund("0"); setDeduction("0"); setReason(""); setChargeId(""); setApplyCents("0"); setPreview(null);
  }, [agreementId, open]);
  const payload = {
    agreementId,
    settlementDate: today(),
    deductions: Number(deduction) > 0 ? [{ amountCents: Number(deduction), reason }] : [],
    applications: chargeId && Number(applyCents) > 0 ? [{ chargeId, amountCents: Number(applyCents) }] : [],
    refundCents: Number(refund),
  };
  return (
    <Drawer title="Move-Out & Deposit Settlement" open={open} onClose={onClose}>
      <Stepper steps={["Settlement", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Apply to charge id<input value={chargeId} onChange={(e) => setChargeId(e.target.value)} /></label>
            <label>Application (cents)<input value={applyCents} onChange={(e) => setApplyCents(e.target.value)} /></label>
            <label>Deduction (cents)<input value={deduction} onChange={(e) => setDeduction(e.target.value)} /></label>
            <label>Deduction reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label>Refund (cents)<input value={refund} onChange={(e) => setRefund(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post("/api/v1/ledger/deposits/settlements/preview", payload));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Held {preview?.heldCents} · remaining {preview?.remainingCents}</p>
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/deposits/settlements", payload);
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function CreditDrawer({
  open, agreementId, mode, onClose, onSaved,
}: { open: boolean; agreementId: string; mode: "allocate" | "refund"; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("0");
  const [chargeId, setChargeId] = useState("");
  useEffect(() => { setStep(0); setAmount("0"); setChargeId(""); }, [agreementId, mode, open]);
  return (
    <Drawer title={mode === "allocate" ? "Allocate credit" : "Refund credit"} open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            {mode === "allocate" ? <label>Charge id<input value={chargeId} onChange={(e) => setChargeId(e.target.value)} /></label> : null}
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>{mode === "allocate" ? "Dr 2200 / Cr 1100" : "Dr 2200 / Cr cash"} for {amount} cents.</p>
            <button className="primary" type="button" onClick={async () => {
              if (mode === "allocate") {
                await api.postFinancial("/api/v1/ledger/credits/allocate", {
                  agreementId, postingDate: today(), allocations: [{ chargeId, amountCents: Number(amount) }],
                });
              } else {
                await api.postFinancial("/api/v1/ledger/credits/refund", {
                  agreementId, amountCents: Number(amount), postingDate: today(),
                });
              }
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function DepositReceiptDrawer({
  open, agreementId, onClose, onSaved,
}: { open: boolean; agreementId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("0");
  useEffect(() => { setStep(0); setAmount("0"); }, [agreementId, open]);
  return (
    <Drawer title="Receive deposit" open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Dr cash / Cr 2100 Security Deposits Held for {amount} cents.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/deposits/receipts", {
                agreementId, amountCents: Number(amount), receiptDate: today(),
              });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function OpeningBalanceDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [code, setCode] = useState("1000");
  const [debit, setDebit] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => { setStep(0); setCode("1000"); setDebit("0"); setPreview(null); }, [entityId, open]);
  const payload = { holdingEntityId: entityId, asOfDate: today(), balances: [{ code, debitCents: Number(debit), creditCents: 0 }] };
  return (
    <Drawer title="Opening balances" open={open} onClose={onClose}>
      <Stepper steps={["Balances", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Account code<input value={code} onChange={(e) => setCode(e.target.value)} /></label>
            <label>Debit (cents)<input value={debit} onChange={(e) => setDebit(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post("/api/v1/ledger/opening-balances/preview", payload));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/opening-balances", payload);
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
  const payload = {
    holdingEntityId: entityId,
    postingDate: today(),
    memo: "Manual journal entry",
    lines: [
      { accountId: debitAccount, debitCents: Number(amount), creditCents: 0 },
      { accountId: creditAccount, debitCents: 0, creditCents: Number(amount) },
    ],
  };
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
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post("/api/v1/ledger/entries/preview", payload));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/entries", payload);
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
  const [accounts, setAccounts] = useState<any[]>([]);
  useEffect(() => {
    setStep(0); setReason(""); setAmount("0");
    if (open && entityId) {
      api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => setAccounts(page.items));
    }
  }, [entryId, entityId, open]);
  return (
    <Drawer title="Adjust journal entry" open={open} onClose={onClose}>
      <Stepper steps={["Adjustment", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <button type="button" onClick={() => { if (reason.trim()) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Post a balanced adjustment of {amount} cents. Reason: {reason}</p>
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>(`/api/v1/ledger/entries/${entryId}/adjust`, {
                reason, postingDate: today(),
                lines: [
                  { accountId: accounts[0]?.id, debitCents: Number(amount), creditCents: 0 },
                  { accountId: accounts[1]?.id ?? accounts[0]?.id, debitCents: 0, creditCents: Number(amount) },
                ],
              });
              onSaved(created.id); onClose();
            }}>Post</button>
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

export function PayBillDrawer({
  open, expense, onClose, onSaved,
}: { open: boolean; expense: any; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("0");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => { setStep(0); setAmount(String(expense?.openCents ?? 0)); setPreview(null); }, [expense?.id, open]);
  return (
    <Drawer title="Pay bill" open={open} onClose={onClose}>
      <Stepper steps={["Payment", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Amount (cents)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post(`/api/v1/ledger/expenses/${expense.id}/payments/preview`, { amountCents: Number(amount) }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial(`/api/v1/ledger/expenses/${expense.id}/payments`, {
                amountCents: Number(amount), paymentDate: today(), method: "bank_transfer",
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
              <li key={row.rowNumber}>{row.postedDate} {row.description} {row.amountCents} {row.duplicate ? "(duplicate)" : ""} {row.errors?.join(", ")}</li>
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
                {items.map((item) => <option key={item.journalLineId} value={item.journalLineId}>{item.entryNumber} {item.amountCents}</option>)}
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

export function CreateBankEntryDrawer({
  open, statementLineId, entityId, onClose, onSaved,
}: { open: boolean; statementLineId: string; entityId: string; onClose: () => void; onSaved: (id: string) => void }) {
  const [step, setStep] = useState(0);
  const [accountId, setAccountId] = useState("");
  const [accounts, setAccounts] = useState<any[]>([]);
  useEffect(() => {
    setStep(0);
    if (open && entityId) {
      api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
        setAccounts(page.items);
        setAccountId(page.items.find((item) => item.code === "4000")?.id ?? page.items[0]?.id ?? "");
      });
    }
  }, [entityId, open]);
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
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Post a bank-created entry and match it to this statement line.</p>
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
