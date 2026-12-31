import { ReviewLines } from "../ledger/workflowShared";
import { formatMoney, labelFor, tryParseCents } from "../../format";
import { MoneyField } from "../../components/MoneyField";

export function TriagePaymentFields({
  agreements,
  agreementId,
  paymentDate,
  method,
  amountCents,
  charges,
  allocs,
  onAgreement,
  onPaymentDate,
  onMethod,
  onAlloc,
}: {
  agreements: any[];
  agreementId: string;
  paymentDate: string;
  method: string;
  amountCents: string;
  charges: any[];
  allocs: Record<string, string>;
  onAgreement: (id: string) => void;
  onPaymentDate: (value: string) => void;
  onMethod: (value: string) => void;
  onAlloc: (chargeId: string, value: string) => void;
}) {
  const allocated = charges.reduce((sum, charge) => sum + (allocs[charge.id] ? tryParseCents(allocs[charge.id]) : 0), 0);
  const remainder = tryParseCents(amountCents) - allocated;
  return (
    <div className="stack">
      <label>Agreement
        <select value={agreementId} onChange={(event) => onAgreement(event.target.value)}>
          <option value="">Select agreement</option>
          {agreements.map((agreement) => <option key={agreement.id} value={agreement.id}>{agreement.code}</option>)}
        </select>
      </label>
      <label>Payment date<input type="date" value={paymentDate} onChange={(event) => onPaymentDate(event.target.value)} /></label>
      <label>Method
        <select value={method} onChange={(event) => onMethod(event.target.value)}>
          <option value="cheque">Cheque</option>
          <option value="e_transfer">E-transfer</option>
          <option value="cash">Cash</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="card">Card</option>
          <option value="other">Other</option>
        </select>
      </label>
      {agreementId ? (
        <>
          <p>Open charges for this agreement. Adjust allocations before preview.</p>
          {charges.length === 0 ? <p>No open charges. The payment will remain as unapplied credit.</p> : null}
          {charges.map((charge) => (
            <MoneyField
              key={charge.id}
              label={`Allocate to ${labelFor(charge.chargeType)} (${formatMoney(charge.openCents, charge.currency)} open)`}
              value={allocs[charge.id] ?? "0"}
              onChange={(value) => onAlloc(charge.id, value)}
            />
          ))}
          <p>Allocated {formatMoney(allocated)}. Unapplied credit remainder: {formatMoney(remainder)}.</p>
        </>
      ) : <p>Select an agreement to load open charges and allocations.</p>}
    </div>
  );
}

export function TriageCoiFields({
  parties,
  insurer,
  policyNumber,
  insuredPartyId,
  effectiveDate,
  expiryDate,
  onChange,
}: {
  parties: any[];
  insurer: string;
  policyNumber: string;
  insuredPartyId: string;
  effectiveDate: string;
  expiryDate: string;
  onChange: (field: string, value: string) => void;
}) {
  return (
    <div className="stack">
      <label>Insurer<input value={insurer} onChange={(event) => onChange("insurer", event.target.value)} /></label>
      <label>Policy number<input value={policyNumber} onChange={(event) => onChange("policyNumber", event.target.value)} /></label>
      <label>Insured party
        <select value={insuredPartyId} onChange={(event) => onChange("insuredPartyId", event.target.value)}>
          <option value="">Select party</option>
          {parties.map((party) => <option key={party.id} value={party.id}>{party.displayName}</option>)}
        </select>
      </label>
      <label>Effective date<input value={effectiveDate} onChange={(event) => onChange("effectiveDate", event.target.value)} /></label>
      <label>Expiry date<input value={expiryDate} onChange={(event) => onChange("expiryDate", event.target.value)} /></label>
    </div>
  );
}

export function TriageLedgerPreview({ preview }: { preview: any }) {
  if (!preview?.createsLedgerEntry) return <p>No Ledger entries will be created.</p>;
  return (
    <div className="stack">
      <ReviewLines lines={preview.ledgerPreview?.lines} />
      {preview.ledgerPreview?.allocatedCents != null ? (
        <p>Allocated {formatMoney(preview.ledgerPreview.allocatedCents)}. Unapplied credit {formatMoney(preview.ledgerPreview.unappliedCents)}.</p>
      ) : null}
    </div>
  );
}
