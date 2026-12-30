import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
import { Stepper } from "../../components/Stepper";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function SetupLedgerDrawer({
  open, entityId, onClose, onSaved,
}: { open: boolean; entityId: string; onClose: () => void; onSaved: () => void }) {
  const [periodStart, setPeriodStart] = useState("2026-01-01");
  const [review, setReview] = useState(false);
  useEffect(() => { setPeriodStart("2026-01-01"); setReview(false); }, [entityId, open]);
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
            <ul>{preview?.lines?.map((line: any, index: number) => (
              <li key={index}>{line.accountCode}: debit {line.debitCents} / credit {line.creditCents}</li>
            ))}</ul>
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
            <ul>{preview?.lines?.map((line: any, index: number) => (
              <li key={index}>{line.accountCode}: debit {line.debitCents} / credit {line.creditCents}</li>
            ))}</ul>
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
      api.get<{ items: any[] }>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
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
            <ul>{preview?.lines?.map((line: any, index: number) => (
              <li key={index}>{line.accountCode ?? line.accountId}: debit {line.debitCents} / credit {line.creditCents}</li>
            ))}</ul>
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
  const [reason, setReason] = useState("Documented deduction");
  const [preview, setPreview] = useState<any>(null);
  useEffect(() => { setStep(0); setRefund("0"); setDeduction("0"); setPreview(null); }, [agreementId, open]);
  return (
    <Drawer title="Move-Out & Deposit Settlement" open={open} onClose={onClose}>
      <Stepper steps={["Settlement", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Deduction (cents)<input value={deduction} onChange={(e) => setDeduction(e.target.value)} /></label>
            <label>Deduction reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label>Refund (cents)<input value={refund} onChange={(e) => setRefund(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post("/api/v1/ledger/deposits/settlements/preview", {
                agreementId,
                settlementDate: today(),
                deductions: Number(deduction) > 0 ? [{ amountCents: Number(deduction), reason }] : [],
                refundCents: Number(refund),
              }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Held {preview?.heldCents} · remaining {preview?.remainingCents}</p>
            <ul>{preview?.lines?.map((line: any, index: number) => (
              <li key={index}>{line.accountCode}: debit {line.debitCents} / credit {line.creditCents}</li>
            ))}</ul>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/deposits/settlements", {
                agreementId,
                settlementDate: today(),
                deductions: Number(deduction) > 0 ? [{ amountCents: Number(deduction), reason }] : [],
                refundCents: Number(refund),
              });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
