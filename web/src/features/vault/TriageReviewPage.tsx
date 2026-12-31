import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { allocationsFromInputs, fifoAllocations, sanitizeApprovalLinks } from "../../../../src/modules/vault/approval-payload";
import { api, type AuthUser, type Page } from "../../api/client";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { Stepper } from "../../components/Stepper";
import { extractionLabel } from "./labels";
import { ConfirmDrawer } from "../../components/ConfirmDrawer";
import { RecordPicker } from "../../components/RecordPicker";
import { centsToInput, formatDate, formatMoney, labelFor, localToday, moneyInputError, requireMoneyCents, tryParseCents } from "../../format";
import { DuplicateWarning } from "./DuplicateWarning";
import { TriageCoiFields, TriageLedgerPreview, TriagePaymentFields } from "./TriageActionFields";
import { TriageDetailsStep, TriageLinksStep } from "./TriageReviewSteps";

const STEPS = ["Check extracted details", "Choose where it belongs", "Choose what to do next", "Review and confirm", "Done"];

export function TriageReviewPage({ user }: { user: AuthUser }) {
  const { id } = useParams();
  const navigate = useNavigate();
  const [item, setItem] = useState<any>(null);
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("other");
  const [documentDate, setDocumentDate] = useState("");
  const [reference, setReference] = useState("");
  const [amountCents, setAmountCents] = useState("");
  const [links, setLinks] = useState<Array<{ targetType: string; targetId: string; label?: string }>>([]);
  const [actionType, setActionType] = useState("file_only");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [done, setDone] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<"file" | "fields">("fields");
  const [accounts, setAccounts] = useState<any[]>([]);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [parties, setParties] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [accountId, setAccountId] = useState("");
  const [paidNow, setPaidNow] = useState(true);
  const [expenseDate, setExpenseDate] = useState(localToday());
  const [dueDate, setDueDate] = useState(localToday());
  const [agreementId, setAgreementId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [paymentDate, setPaymentDate] = useState(localToday());
  const [method, setMethod] = useState("cheque");
  const [charges, setCharges] = useState<any[]>([]);
  const [allocs, setAllocs] = useState<Record<string, string>>({});
  const [ledgerType, setLedgerType] = useState<"expense" | "payment">("expense");
  const [ledgerId, setLedgerId] = useState("");
  const [existingDocumentId, setExistingDocumentId] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [preview, setPreview] = useState<any>(null);
  const [insurer, setInsurer] = useState("");
  const [policyNumber, setPolicyNumber] = useState("");
  const [insuredPartyId, setInsuredPartyId] = useState("");
  const [effectiveDate, setEffectiveDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");

  async function reload() {
    if (!id) return;
    const data = await api.get<any>(`/api/v1/triage/${id}`);
    setItem(data);
    const draft = data.draft ?? {};
    const fields = data.extraction?.result?.fields ?? [];
    const field = (name: string) => draft[name] ?? fields.find((entry: any) => entry.name === name)?.value ?? "";
    setTitle(draft.title ?? data.fileName ?? "");
    setCategory(data.selectedCategory ?? data.detectedCategory ?? field("category") ?? "other");
    setDocumentDate(field("documentDate"));
    setReference(field("reference"));
    const extractedAmount = field("amountCents");
    setAmountCents(extractedAmount === "" || extractedAmount == null ? "" : centsToInput(Number(extractedAmount)));
    if (Array.isArray(draft.links)) setLinks(draft.links.map((link: any) => ({ ...link, label: (data.suggestedLinks ?? []).find((suggested: any) => suggested.targetId === link.targetId)?.label ?? link.label })));
    setInsurer(draft.insurer ?? field("insurer"));
    setPolicyNumber(draft.policyNumber ?? field("policyNumber") ?? field("reference"));
    setEffectiveDate(draft.effectiveDate ?? field("documentDate"));
    setExpiryDate(draft.expiryDate ?? field("coiExpiry"));
    const entityId = data.holdingEntityId;
    api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
      setAccounts(page.items.filter((account) => account.type === "expense"));
      if (!accountId && page.items[0]) setAccountId(page.items.find((account) => account.type === "expense")?.id ?? "");
    }).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/agreements?holdingEntityId=${entityId}&limit=200`).then((page) => setAgreements(page.items)).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/parties?limit=200`).then((page) => setParties(page.items)).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/ledger/expenses?holdingEntityId=${entityId}&limit=50`).then((page) => setExpenses(page.items)).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/ledger/payments?holdingEntityId=${entityId}&limit=50`).then((page) => setPayments(page.items)).catch(() => undefined);
  }

  useEffect(() => { reload().catch((err) => setError(err.message)); }, [id]);

  useEffect(() => {
    if (actionType !== "log_payment" || !agreementId) {
      setCharges([]);
      setAllocs({});
      return;
    }
    api.get<Page<any>>(`/api/v1/ledger/charges?agreementId=${agreementId}&limit=200`).then((page) => {
      const openCharges = page.items.filter((charge) => Number(charge.openCents) > 0 && charge.status !== "reversed");
      setCharges(openCharges);
      const fifo = fifoAllocations(openCharges.map((charge) => ({ id: charge.id, openCents: Number(charge.openCents) })), tryParseCents(amountCents));
      setAllocs(Object.fromEntries(openCharges.map((charge) => [charge.id, centsToInput(fifo.find((item) => item.chargeId === charge.id)?.amountCents ?? 0)])));
    }).catch(() => { setCharges([]); setAllocs({}); });
  }, [actionType, agreementId, amountCents]);

  if (!item) return <p>{error ?? "Loading review…"}</p>;
  const extracted = item.extraction?.result?.fields ?? [];
  const original = (name: string) => extracted.find((field: any) => field.name === name)?.value;
  const selectedParty = links.find((link) => link.targetType === "party")?.targetId ?? partyId;
  const exactFile = (item.duplicates ?? []).find((dup: any) => dup.kind === "exact_file" && dup.vaultDocumentId);
  const allocationError = Object.values(allocs).map((value) => moneyInputError(value || "0", false)).find(Boolean) ?? null;
  const amountError = (actionType === "record_expense" || actionType === "log_payment") ? moneyInputError(amountCents) : moneyInputError(amountCents, false);
  const paymentAllocations = allocationsFromInputs(
    charges,
    Object.fromEntries(Object.entries(allocs).map(([id, value]) => [id, String(value ? tryParseCents(value) : 0)])),
  );

  function approveBody() {
    if (amountError) throw new Error(amountError);
    if (actionType === "log_payment" && allocationError) throw new Error(allocationError);
    const action: any = { type: actionType };
    if (actionType === "record_expense") {
      action.expense = {
        holdingEntityId: item.holdingEntityId,
        vendorPartyId: selectedParty || undefined,
        accountId,
        amountCents: requireMoneyCents(amountCents),
        expenseDate,
        dueDate: paidNow ? undefined : dueDate,
        paidNow,
        reference: reference || undefined,
        currency: "CAD",
      };
    }
    if (actionType === "log_payment") {
      action.payment = {
        partyId: selectedParty,
        agreementId,
        amountCents: requireMoneyCents(amountCents),
        paymentDate,
        method,
        reference: reference || undefined,
        currency: "CAD",
        allocations: paymentAllocations,
      };
    }
    if (actionType === "link_existing_ledger") {
      action.ledgerType = ledgerType;
      action.ledgerId = ledgerId;
    }
    if (actionType === "link_existing_document") {
      action.existingDocumentId = existingDocumentId || exactFile?.vaultDocumentId;
    }
    if (actionType === "save_coi") {
      action.coi = {
        insuredPartyId: insuredPartyId || selectedParty,
        insurer,
        policyNumber,
        effectiveDate,
        expiryDate,
        assetId: links.find((link) => link.targetType === "asset")?.targetId,
        agreementId: links.find((link) => link.targetType === "agreement")?.targetId,
      };
    }
    return {
      expectedVersion: item.version,
      title,
      category,
      documentDate: documentDate || null,
      reference: reference || null,
      metadata: { amountCents: amountCents ? requireMoneyCents(amountCents) : undefined, currency: "CAD" },
      links: sanitizeApprovalLinks(links),
      action,
      duplicateOverrideReason: overrideReason || undefined,
    };
  }

  async function saveDraft() {
    try {
      await api.patch(`/api/v1/triage/${id}`, {
        expectedVersion: item.version,
        selectedCategory: category,
        draft: {
          title, documentDate, reference, amountCents: amountCents ? requireMoneyCents(amountCents) : "",
          links: sanitizeApprovalLinks(links),
          insurer, policyNumber, insuredPartyId, effectiveDate, expiryDate,
        },
      });
      navigate("/vault?section=triage");
    } catch (err) {
      setConflict(true);
      setError(err instanceof Error ? err.message : "Unable to save draft");
    }
  }

  async function loadPreview() {
    try {
      setPreview(await api.post(`/api/v1/triage/${id}/preview`, approveBody()));
      setError(null);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to preview approval");
    }
  }

  async function approve() {
    try {
      const result = await api.postFinancial<any>(`/api/v1/triage/${id}/approve`, approveBody());
      setDone(result);
      setStep(4);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
      if (String(err).includes("someone else") || (err as any).code === "stale_version") setConflict(true);
    }
  }

  return (
    <section className="stack">
      <Breadcrumbs items={[{ label: "Triage Inbox", to: "/vault?section=triage" }, { label: item.fileName ?? "Review" }]} />
      <h1>Review uploaded file</h1>
      <p>{extractionLabel(item.extractionState)}</p>
      {item.extractionState === "failed" || item.extractionState === "manual" ? (
        <div className="row">
          <button type="button" onClick={() => api.post(`/api/v1/triage/${id}/extract`).then(reload)}>Retry text extraction</button>
          <button type="button" onClick={() => api.patch(`/api/v1/triage/${id}`, { expectedVersion: item.version, markManual: true }).then(reload)}>Enter details manually</button>
        </div>
      ) : null}
      {conflict ? <p>This file was changed by someone else. <button type="button" onClick={() => { setConflict(false); void reload(); }}>Reload latest version</button></p> : null}
      {error ? <p>{error}</p> : null}
      <DuplicateWarning duplicates={item.duplicates} onReject={item.reviewState === "awaiting_review" ? () => { void api.post(`/api/v1/triage/${id}/reject`, { expectedVersion: item.version, reason: "Rejected as duplicate" }).then(() => navigate("/vault?section=rejected")); } : undefined} />
      <Stepper steps={STEPS} current={step}>
        {step === 0 ? (
          <TriageDetailsStep
            id={id!}
            contentType={item.contentType}
            mobileTab={mobileTab}
            title={title}
            documentDate={documentDate}
            reference={reference}
            amountCents={amountCents}
            original={original}
            onMobileTab={setMobileTab}
            onTitle={setTitle}
            onDocumentDate={setDocumentDate}
            onReference={setReference}
            onAmountCents={setAmountCents}
            onSaveDraft={() => void saveDraft()}
            onContinue={() => setStep(1)}
          />
        ) : null}
        {step === 1 ? (
          <TriageLinksStep
            category={category}
            suggestedLinks={item.suggestedLinks ?? []}
            links={links}
            onCategory={setCategory}
            onSelect={(link) => setLinks((current) => current.some((entry) => entry.targetId === link.targetId) ? current : [...current, { targetType: link.targetType, targetId: link.targetId, label: link.label }])}
            onBack={() => setStep(0)}
            onContinue={() => setStep(2)}
          />
        ) : null}
        {step === 2 ? (
          <div className="stack">
            {[
              ["file_only", "File document only"],
              ["link_existing_ledger", "Attach to an existing expense or payment"],
              ["record_expense", "Record a new expense"],
              ["log_payment", "Log a payment"],
              ["save_coi", "Save insurance certificate"],
              ["attach_inspection_file", "Attach to inspection"],
              ["link_existing_document", exactFile ? "Link to the existing Vault document" : "Link existing document"],
            ].map(([value, label]) => (
              <label key={value} className="row">
                <input type="radio" name="action" checked={actionType === value} onChange={() => setActionType(value)} />
                {label}
              </label>
            ))}
            {actionType === "record_expense" ? (
              <div className="stack">
                <label>Expense account
                  <select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
                    <option value="">Select account</option>
                    {accounts.map((account) => <option key={account.id} value={account.id}>{account.code} {account.name}</option>)}
                  </select>
                </label>
                <label>Expense date<input type="date" value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} /></label>
                <label className="row"><input type="checkbox" checked={paidNow} onChange={(event) => setPaidNow(event.target.checked)} /> Paid now</label>
                {!paidNow ? <label>Due date<input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label> : null}
              </div>
            ) : null}
            {actionType === "log_payment" ? (
              <TriagePaymentFields
                agreements={agreements}
                agreementId={agreementId}
                paymentDate={paymentDate}
                method={method}
                amountCents={amountCents}
                charges={charges}
                allocs={allocs}
                onAgreement={(next) => {
                  setAgreementId(next);
                  const agreement = agreements.find((entry) => entry.id === next);
                  setPartyId(agreement?.parties?.[0]?.id ?? selectedParty);
                }}
                onPaymentDate={setPaymentDate}
                onMethod={setMethod}
                onAlloc={(chargeId, value) => setAllocs((current) => ({ ...current, [chargeId]: value }))}
              />
            ) : null}
            {actionType === "save_coi" ? (
              <TriageCoiFields
                parties={parties}
                insurer={insurer}
                policyNumber={policyNumber}
                insuredPartyId={insuredPartyId || selectedParty}
                effectiveDate={effectiveDate}
                expiryDate={expiryDate}
                onChange={(field, value) => {
                  if (field === "insurer") setInsurer(value);
                  if (field === "policyNumber") setPolicyNumber(value);
                  if (field === "insuredPartyId") setInsuredPartyId(value);
                  if (field === "effectiveDate") setEffectiveDate(value);
                  if (field === "expiryDate") setExpiryDate(value);
                }}
              />
            ) : null}
            {actionType === "link_existing_ledger" ? (
              <div className="stack">
                <label>Ledger type
                  <select value={ledgerType} onChange={(event) => setLedgerType(event.target.value as "expense" | "payment")}>
                    <option value="expense">Expense</option>
                    <option value="payment">Payment</option>
                  </select>
                </label>
                <label>Record
                  <select value={ledgerId} onChange={(event) => setLedgerId(event.target.value)}>
                    <option value="">Select record</option>
                    {(ledgerType === "expense" ? expenses : payments).map((row) => (
                      <option key={row.id} value={row.id}>{row.reference ?? row.entryNumber ?? "Record"} · {formatDate(row.expenseDate ?? row.paymentDate)} · {formatMoney(row.amountCents, row.currency)}</option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
            {actionType === "link_existing_document" ? (
              <RecordPicker label="Existing document" targetType="vault_document" value={existingDocumentId || exactFile?.vaultDocumentId || ""} onChange={setExistingDocumentId} holdingEntityId={item.holdingEntityId} />
            ) : null}
            <button type="button" onClick={() => setStep(1)}>Back</button>
            {amountError || allocationError ? <p role="alert">{amountError || allocationError}</p> : null}
            <button type="button" className="primary" onClick={() => void loadPreview()}>Preview approval</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <p>
              File this {labelFor(category)} in the Document Vault
              {links[0] ? `, link it to ${links[0].label ?? links[0].targetId}` : ""}
              {actionType === "record_expense" ? `, and record an expense of ${formatMoney(tryParseCents(amountCents))}` : ""}
              {actionType === "log_payment" ? `, and log a payment of ${formatMoney(tryParseCents(amountCents))}` : ""}
              {actionType === "save_coi" ? `, and save insurance certificate ${policyNumber || "without a policy number"}` : ""}.
            </p>
            {actionType === "save_coi" ? (
              <ul>
                <li>Insurer: {insurer}</li>
                <li>Policy number: {policyNumber}</li>
                <li>Insured party: {parties.find((party) => party.id === (insuredPartyId || selectedParty))?.displayName ?? (insuredPartyId || selectedParty)}</li>
                <li>Effective date: {effectiveDate}</li>
                <li>Expiry date: {expiryDate}</li>
              </ul>
            ) : null}
            <TriageLedgerPreview preview={preview} />
            {(preview?.duplicates ?? []).length ? (
              <div>
                <p>Duplicate warnings</p>
                <ul>{preview.duplicates.map((dup: any, index: number) => <li key={index}>{dup.kind}: {dup.title}</li>)}</ul>
                <DuplicateWarning duplicates={preview.duplicates} />
                {preview.duplicates.some((dup: any) => dup.kind === "suspected_financial") ? (
                  <label>Override reason for suspected duplicate<input value={overrideReason} onChange={(event) => setOverrideReason(event.target.value)} /></label>
                ) : null}
              </div>
            ) : null}
            <button type="button" onClick={() => setStep(2)}>Back</button>
            <button type="button" className="primary" onClick={() => void approve()}>
              {actionType === "record_expense" ? "Approve and record expense" : actionType === "log_payment" ? "Approve and log payment" : "Approve and file document"}
            </button>
          </div>
        ) : null}
        {step === 4 && done ? (
          <div className="stack">
            <p>Approved and filed.</p>
            <Link to={`/vault/documents/${done.document.id}`}>Open Vault document</Link>
            {done.created?.coiId ? <Link to={`/operations/coi/${done.created.coiId}`}>Open insurance certificate</Link> : null}
            {done.created?.paymentId ? <Link to={`/ledger/payments/${done.created.paymentId}`}>Open payment</Link> : null}
            <button type="button" onClick={() => navigate("/vault?section=triage")}>Review next file</button>
          </div>
        ) : null}
      </Stepper>
      {item.reviewState === "awaiting_review" ? (
        <button type="button" onClick={() => setRejectOpen(true)}>Reject</button>
      ) : null}
      <ConfirmDrawer
        title="Reject"
        open={rejectOpen}
        onClose={() => setRejectOpen(false)}
        summary="The file will not be added to the Vault."
        confirmLabel="Reject"
        onConfirm={async () => {
          await api.post(`/api/v1/triage/${id}/reject`, { expectedVersion: item.version, reason: rejectReason || "Rejected" });
          navigate("/vault?section=rejected");
        }}
      >
        <label>Reject reason<input value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} /></label>
      </ConfirmDrawer>
      {item.reviewState === "rejected" && user.role !== "viewer" ? <button type="button" onClick={() => api.post(`/api/v1/triage/${id}/restore`, { expectedVersion: item.version }).then(reload)}>Restore to inbox</button> : null}
    </section>
  );
}
