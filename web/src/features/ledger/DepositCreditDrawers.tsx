import { useEffect, useState } from "react";
import { api, type Page } from "../../api/client";
import { formatDate, formatMoney, inputToCents, labelFor, tryParseCents } from "../../format";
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
  const [charges, setCharges] = useState<any[]>([]);
  useEffect(() => {
    setStep(0); setRefund("0"); setDeduction("0"); setReason(""); setChargeId(""); setApplyCents("0"); setPreview(null);
    if (open && agreementId) {
      api.get<Page<any>>(`/api/v1/ledger/charges?agreementId=${agreementId}&limit=200`).then((page) => {
        setCharges(page.items.filter((charge) => Number(charge.openCents) > 0 && charge.status !== "reversed"));
      }).catch(() => setCharges([]));
    }
  }, [agreementId, open]);
  const payload = {
    agreementId,
    settlementDate: today(),
    deductions: tryParseCents(deduction || "0") > 0 ? [{ amountCents: tryParseCents(deduction || "0"), reason }] : [],
    applications: chargeId && tryParseCents(applyCents || "0") > 0 ? [{ chargeId, amountCents: tryParseCents(applyCents || "0") }] : [],
    refundCents: tryParseCents(refund || "0"),
  };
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
            <label>Application (CAD)<input value={applyCents} onChange={(e) => setApplyCents(e.target.value)} /></label>
            <label>Deduction (CAD)<input value={deduction} onChange={(e) => setDeduction(e.target.value)} /></label>
            <label>Deduction reason<input value={reason} onChange={(e) => setReason(e.target.value)} /></label>
            <label>Refund (CAD)<input value={refund} onChange={(e) => setRefund(e.target.value)} /></label>
            <button type="button" onClick={async () => {
              setPreview(await api.post("/api/v1/ledger/deposits/settlements/preview", payload));
              setStep(1);
            }}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Held {formatMoney(preview?.heldCents)} · remaining {formatMoney(preview?.remainingCents)}</p>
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
            <label>Amount (CAD)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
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
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>{mode === "allocate" ? "Dr 2200 / Cr 1100" : "Dr 2200 / Cr cash"} for {formatMoney(tryParseCents(amount || "0"))}.</p>
            <button className="primary" type="button" onClick={async () => {
              if (mode === "allocate") {
                await api.postFinancial("/api/v1/ledger/credits/allocate", {
                  agreementId, postingDate: today(), allocations: [{ chargeId, amountCents: inputToCents(amount) }],
                });
              } else {
                await api.postFinancial("/api/v1/ledger/credits/refund", {
                  agreementId, amountCents: inputToCents(amount), postingDate: today(),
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
            <label>Amount (CAD)<input value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <button type="button" onClick={() => setStep(1)}>Review</button>
          </div>
        ) : (
          <div className="stack">
            <p>Dr cash / Cr 2100 Security Deposits Held for {formatMoney(tryParseCents(amount || "0"))}.</p>
            <button className="primary" type="button" onClick={async () => {
              await api.postFinancial("/api/v1/ledger/deposits/receipts", {
                agreementId, amountCents: inputToCents(amount), receiptDate: today(),
              });
              onSaved(); onClose();
            }}>Post</button>
          </div>
        )}
      </Stepper>
    </Drawer>
  );
}
