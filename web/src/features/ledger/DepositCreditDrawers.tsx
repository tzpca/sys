import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { formatDate, formatMoney, labelFor, moneyInputError, requireMoneyCents, tryParseCents } from "../../format";
import { Drawer } from "../../components/Drawer";
import { MoneyField } from "../../components/MoneyField";
import { Stepper } from "../../components/Stepper";
import { ReviewLines, today } from "./workflowShared";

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
  const [charges, setCharges] = useState<any[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    setStep(0); setRefund("0"); setDeduction("0"); setReason(""); setChargeId(""); setApplyCents("0"); setPreview(null); setError("");
    if (open && agreementId) {
      api.get<Page<any>>(`/api/v1/ledger/charges?agreementId=${agreementId}&limit=200`).then((page) => {
        setCharges(page.items.filter((charge) => Number(charge.openCents) > 0 && charge.status !== "reversed"));
      }).catch(() => setCharges([]));
    }
  }, [agreementId, open]);
  function settlementPayload() {
    const deductionError = moneyInputError(deduction || "0", false);
    const applyError = moneyInputError(applyCents || "0", false);
    const refundError = moneyInputError(refund || "0", false);
    if (deductionError || applyError || refundError) {
      throw new Error(deductionError || applyError || refundError || "Enter a valid currency amount.");
    }
    const deductionCents = requireMoneyCents(deduction || "0", false);
    const applyAmount = requireMoneyCents(applyCents || "0", false);
    return {
      agreementId,
      settlementDate: today(),
      deductions: deductionCents > 0 ? [{ amountCents: deductionCents, reason }] : [],
      applications: chargeId && applyAmount > 0 ? [{ chargeId, amountCents: applyAmount }] : [],
      refundCents: requireMoneyCents(refund || "0", false),
    };
  }
  return (
    <Drawer title="Move-Out & Deposit Settlement" open={open} onClose={onClose}>
      <Stepper steps={["Settlement", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <label>Apply to charge
              <select value={chargeId} onChange={(e) => setChargeId(e.target.value)}>
                <option value="">None</option>
                {charges.map((charge) => (
                  <option key={charge.id} value={charge.id}>{labelFor(charge.chargeType)} · {formatDate(charge.dueDate)} · {formatMoney(charge.openCents, charge.currency)}</option>
                ))}
              </select>
            </label>
            <MoneyField label="Application" value={applyCents} onChange={setApplyCents} />
            <MoneyField label="Deduction" value={deduction} onChange={setDeduction} />
            <label>Deduction reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <MoneyField label="Refund" value={refund} onChange={setRefund} />
            {error ? <p role="alert">{error}</p> : null}
            <button type="button" onClick={async () => {
              try {
                setPreview(await api.post("/api/v1/ledger/deposits/settlements/preview", settlementPayload()));
                setError("");
                setStep(1);
              } catch (err) {
                setError(err instanceof Error ? err.message : "Preview failed");
              }
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Held {formatMoney(preview?.heldCents)} · remaining {formatMoney(preview?.remainingCents)}</p>
            <ReviewLines lines={preview?.lines} />
            {error ? <p role="alert">{error}</p> : null}
            <button className="primary" type="button" onClick={async () => {
              try {
                await api.postFinancial("/api/v1/ledger/deposits/settlements", settlementPayload());
                onSaved(); onClose();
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

export function CreditDrawer({
  open, agreementId, mode, onClose, onSaved,
}: { open: boolean; agreementId: string; mode: "allocate" | "refund"; onClose: () => void; onSaved: () => void }) {
  const [step, setStep] = useState(0);
  const [amount, setAmount] = useState("0");
  const [chargeId, setChargeId] = useState("");
  const [charges, setCharges] = useState<any[]>([]);
  useEffect(() => {
    setStep(0); setAmount("0"); setChargeId("");
    if (open && agreementId && mode === "allocate") {
      api.get<Page<any>>(`/api/v1/ledger/charges?agreementId=${agreementId}&limit=200`).then((page) => {
        setCharges(page.items.filter((charge) => Number(charge.openCents) > 0 && charge.status !== "reversed"));
      }).catch(() => setCharges([]));
    }
  }, [agreementId, mode, open]);
  return (
    <Drawer title={mode === "allocate" ? "Allocate credit" : "Refund credit"} open={open} onClose={onClose}>
      <Stepper steps={["Details", "Review"]} current={step}>
        {step === 0 ? (
          <div className="stack">
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
            {mode === "allocate" ? (
              <label>Charge
                <select value={chargeId} onChange={(e) => setChargeId(e.target.value)}>
                  <option value="">Select charge</option>
                  {charges.map((charge) => (
                    <option key={charge.id} value={charge.id}>{labelFor(charge.chargeType)} · {formatDate(charge.dueDate)} · {formatMoney(charge.openCents, charge.currency)}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <button type="button" onClick={() => {
              if (moneyInputError(amount)) return;
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>{mode === "allocate" ? "Dr 2200 / Cr 1100" : "Dr 2200 / Cr cash"} for {formatMoney(tryParseCents(amount || "0"))}.</p>
            <button className="primary" type="button" onClick={async () => {
              try {
                const amountCents = requireMoneyCents(amount);
                if (mode === "allocate") {
                  await api.postFinancial("/api/v1/ledger/credits/allocate", {
                    agreementId, postingDate: today(), allocations: [{ chargeId, amountCents }],
                  });
                } else {
                  await api.postFinancial("/api/v1/ledger/credits/refund", {
                    agreementId, amountCents, postingDate: today(),
                  });
                }
                onSaved(); onClose();
              } catch {
                setStep(0);
              }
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
            <MoneyField label="Amount" value={amount} onChange={setAmount} required />
            <button type="button" onClick={() => { if (!moneyInputError(amount)) setStep(1); }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Dr cash / Cr 2100 Security Deposits Held for {formatMoney(tryParseCents(amount || "0"))}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/deposits/receipts", {
                agreementId, amountCents: requireMoneyCents(amount), receiptDate: today(),
              });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
