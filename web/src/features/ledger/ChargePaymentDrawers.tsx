import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { formatMoney, inputToCents, labelFor, moneyInputError, requireMoneyCents, tryParseCents } from "../../format";
import { Drawer } from "../../components/Drawer";
import { MoneyField } from "../../components/MoneyField";
import { Stepper } from "../../components/Stepper";
import { ReviewLines, today } from "./workflowShared";

export function SetupLedgerDrawer({
  open, entityId, entities = [], onClose, onSaved,
}: { open: boolean; entityId: string; entities?: Array<{ id: string; legalName: string }>; onClose: () => void; onSaved: (entityId: string) => void }) {
  const [periodStart, setPeriodStart] = useState(today());
  const [review, setReview] = useState(false);
  const [selectedEntityId, setSelectedEntityId] = useState(entityId);
  useEffect(() => {
    setPeriodStart(today());
    setReview(false);
    setSelectedEntityId(entityId || entities[0]?.id || "");
  }, [entityId, open, entities]);
  const selectedName = entities.find((entity) => entity.id === selectedEntityId)?.legalName;
  return (
    <Drawer title="Set up ledger" open={open} onClose={onClose}>
      {!review ? (
        <div className="stack">
          {entities.length > 0 ? (
            <label>Holding Entity
              <select value={selectedEntityId} onChange={(e) => setSelectedEntityId(e.target.value)}>
                <option value="">Select holding entity</option>
                {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.legalName}</option>)}
              </select>
            </label>
          ) : null}
          <label>First period start<input type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} /></label>
          <button type="button" onClick={() => { if (selectedEntityId) setReview(true); }}>Review</button>
        </div>
      ) : (
        <div className="stack">
          <p>Create the ledger book{selectedName ? ` for ${selectedName}` : ""} and first open period starting {periodStart}.</p>
          <button className="primary" type="button" onClick={async () => {
            await api.postFinancial("/api/v1/ledger/books", { holdingEntityId: selectedEntityId, periodStart });
            onSaved(selectedEntityId); onClose();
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
  const [error, setError] = useState("");
  useEffect(() => {
    setStep(0); setChargeType("rent"); setServiceStart(today()); setServiceEnd(today()); setDueDate(today());
    setAmount(""); setReason(""); setPreview(null); setError("");
  }, [agreementId, open]);
  return (
    <Drawer title="Post Charge" open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Charge type
              <select value={chargeType} onChange={(e) => setChargeType(e.target.value)}>
                {["rent", "parking", "storage", "late_fee", "other", "deposit_due"].map((item) => <option key={item} value={item}>{labelFor(item)}</option>)}
              </select>
            </label>
            <label>Service start<input type="date" value={serviceStart} onChange={(e) => setServiceStart(e.target.value)} /></label>
            <label>Service end<input type="date" value={serviceEnd} onChange={(e) => setServiceEnd(e.target.value)} /></label>
            <label>Due date<input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></label>
            <MoneyField label="Amount override" value={amount} onChange={setAmount} />
            <label>Override reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" onClick={async () => {
              try {
                const body: any = { agreementId, chargeType, serviceStart, serviceEnd, dueDate };
                if (amount) body.amountCents = inputToCents(amount);
                if (reason) body.overrideReason = reason;
                setPreview(await api.post("/api/v1/ledger/charges/preview", body));
                setError("");
                setStep(1);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Preview failed");
              }
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Amount {formatMoney(preview?.amountCents)}{preview?.cpiRateMissing ? " (CPI rate missing)" : ""}.</p>
            <ReviewLines lines={preview?.lines} />
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                const body: any = { agreementId, chargeType, serviceStart, serviceEnd, dueDate };
                if (amount) body.amountCents = inputToCents(amount);
                if (reason) body.overrideReason = reason;
                const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/charges", body);
                onSaved(created.id); onClose();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Post failed");
              }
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
  const [charges, setCharges] = useState<any[]>([]);
  const [allocs, setAllocs] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<any>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setStep(0); setAmount("0"); setDate(today()); setMethod("cheque"); setReference(""); setPreview(null); setError("");
    if (open && agreementId) {
      api.get<Page<any>>(`/api/v1/ledger/charges?agreementId=${agreementId}&limit=200`).then((page) => {
        const openCharges = page.items.filter((charge) => Number(charge.openCents) > 0 && charge.status !== "reversed");
        setCharges(openCharges);
        setAllocs(Object.fromEntries(openCharges.map((charge) => [charge.id, "0"])));
      }).catch(() => setCharges([]));
    }
  }, [agreementId, partyId, open]);
  const allocationError = charges.map((charge) => moneyInputError(allocs[charge.id] ?? "0", false)).find(Boolean) ?? moneyInputError(amount);
  const allocations = charges
    .map((charge) => ({ chargeId: charge.id, amountCents: tryParseCents(allocs[charge.id] ?? "0") }))
    .filter((item) => item.amountCents > 0);
  const allocated = allocations.reduce((sum, item) => sum + item.amountCents, 0);
  const remainder = tryParseCents(amount || "0") - allocated;
  return (
    <Drawer title="Log Payment" open={open} onClose={onClose}>
      <Stepper steps={["Payment", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
            <label>Date<input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
            <label>Method
              <select value={method} onChange={(e) => setMethod(e.target.value)}>
                {["cheque", "cash", "e_transfer", "bank_transfer", "card", "other"].map((item) => <option key={item} value={item}>{labelFor(item)}</option>)}
              </select>
            </label>
            <label>Reference / cheque number<input value={reference} onChange={(e) => setReference(e.target.value)} /></label>
            {charges.map((charge) => (
              <MoneyField
                key={charge.id}
                label={`Allocate to ${labelFor(charge.chargeType)} (${formatMoney(charge.openCents, charge.currency)} open)`}
                value={allocs[charge.id] ?? "0"}
                onChange={(value) => setAllocs((current) => ({ ...current, [charge.id]: value }))}
              />
            ))}
            <p>Unapplied credit remainder: {formatMoney(remainder)}</p>
            {allocationError ? <p role="alert">{allocationError}</p> : null}
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" onClick={async () => {
              try {
                if (allocationError) throw new Error(allocationError);
                setPreview(await api.post("/api/v1/ledger/payments/preview", {
                  partyId, agreementId, amountCents: requireMoneyCents(amount), paymentDate: date, method, reference, allocations,
                }));
                setError("");
                setStep(1);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Preview failed");
              }
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <p>Allocated {formatMoney(allocated)}. Unapplied credit {formatMoney(remainder)}.</p>
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                if (allocationError) throw new Error(allocationError);
                const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/payments", {
                  partyId, agreementId, amountCents: requireMoneyCents(amount), paymentDate: date, method, reference, allocations,
                });
                onSaved(created.id); onClose();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Post failed");
              }
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}

export function AllocatePaymentDrawer({
  open, paymentId, agreementId, onClose, onSaved,
}: { open: boolean; paymentId: string; agreementId: string; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [charges, setCharges] = useState<any[]>([]);
  const [allocs, setAllocs] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  useEffect(() => {
    setStep(0); setError("");
    if (open && agreementId) {
      api.get<Page<any>>(`/api/v1/ledger/charges?agreementId=${agreementId}&limit=200`).then((page) => {
        const openCharges = page.items.filter((charge) => Number(charge.openCents) > 0 && charge.status !== "reversed");
        setCharges(openCharges);
        setAllocs(Object.fromEntries(openCharges.map((charge) => [charge.id, "0"])));
      }).catch(() => setCharges([]));
    }
  }, [agreementId, open, paymentId]);
  const allocationError = charges.map((charge) => moneyInputError(allocs[charge.id] ?? "0", false)).find(Boolean) ?? null;
  const allocations = charges
    .map((charge) => ({ chargeId: charge.id, amountCents: tryParseCents(allocs[charge.id] ?? "0") }))
    .filter((item) => item.amountCents > 0);
  return (
    <Drawer title="Allocate payment" open={open} onClose={onClose}>
      <Stepper steps={["Allocations", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            {charges.map((charge) => (
              <MoneyField
                key={charge.id}
                label={`Allocate to ${labelFor(charge.chargeType)} (${formatMoney(charge.openCents, charge.currency)} open)`}
                value={allocs[charge.id] ?? "0"}
                onChange={(value) => setAllocs((current) => ({ ...current, [charge.id]: value }))}
              />
            ))}
            {allocationError ? <p role="alert">{allocationError}</p> : null}
            <button type="button" onClick={() => { if (!allocationError && allocations.length) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Allocate {formatMoney(allocations.reduce((sum, item) => sum + item.amountCents, 0))} across {allocations.length} charges.</p>
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                if (allocationError) throw new Error(allocationError);
                await api.postFinancial(`/api/v1/ledger/payments/${paymentId}/allocations`, { allocations });
                onSaved(); onClose();
              } catch (err) {
                setError(err instanceof Error ? err.message : "Allocation failed");
              }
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
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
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
                holdingEntityId: entityId, accountId, amountCents: inputToCents(amount), expenseDate: date, paidNow, dueDate,
              }));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <ReviewLines lines={preview?.lines} />
            <button className="primary" type="button" onClick={async () => {
              const created = await api.postFinancial<{ id: string }>("/api/v1/ledger/expenses", {
                holdingEntityId: entityId, accountId, amountCents: inputToCents(amount), expenseDate: date, paidNow, dueDate,
              });
              onSaved(created.id); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
