import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { Drawer } from "../../components/Drawer";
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
