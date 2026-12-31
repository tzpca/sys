import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, type AuthUser, type Page } from "../../api/client";
import { Breadcrumbs } from "../../components/Breadcrumbs";
import { Stepper } from "../../components/Stepper";
import { extractionLabel } from "./labels";
import { FilePreview } from "./FilePreview";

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
  const [mobileTab, setMobileTab] = useState<"file" | "fields">("fields");
  const [accounts, setAccounts] = useState<any[]>([]);
  const [agreements, setAgreements] = useState<any[]>([]);
  const [expenses, setExpenses] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [accountId, setAccountId] = useState("");
  const [paidNow, setPaidNow] = useState(true);
  const [expenseDate, setExpenseDate] = useState("2026-01-15");
  const [dueDate, setDueDate] = useState("2026-01-31");
  const [agreementId, setAgreementId] = useState("");
  const [partyId, setPartyId] = useState("");
  const [paymentDate, setPaymentDate] = useState("2026-01-16");
  const [method, setMethod] = useState("cheque");
  const [ledgerType, setLedgerType] = useState<"expense" | "payment">("expense");
  const [ledgerId, setLedgerId] = useState("");
  const [existingDocumentId, setExistingDocumentId] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [preview, setPreview] = useState<any>(null);

  async function reload() {
    if (!id) return;
    const data = await api.get<any>(`/api/v1/triage/${id}`);
    setItem(data);
    const draft = data.draft ?? {};
    const fields = data.extraction?.result?.fields ?? [];
    const field = (name: string) => draft[name] ?? fields.find((item: any) => item.name === name)?.value ?? "";
    setTitle(draft.title ?? data.fileName ?? "");
    setCategory(data.selectedCategory ?? data.detectedCategory ?? field("category") ?? "other");
    setDocumentDate(field("documentDate"));
    setReference(field("reference"));
    setAmountCents(field("amountCents"));
    const entityId = data.holdingEntityId;
    api.get<Page<any>>(`/api/v1/ledger/accounts?holdingEntityId=${entityId}&limit=200`).then((page) => {
      setAccounts(page.items.filter((account) => account.type === "expense"));
      if (!accountId && page.items[0]) setAccountId(page.items.find((account) => account.type === "expense")?.id ?? "");
    }).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/agreements?holdingEntityId=${entityId}&limit=200`).then((page) => setAgreements(page.items)).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/ledger/expenses?holdingEntityId=${entityId}&limit=50`).then((page) => setExpenses(page.items)).catch(() => undefined);
    api.get<Page<any>>(`/api/v1/ledger/payments?holdingEntityId=${entityId}&limit=50`).then((page) => setPayments(page.items)).catch(() => undefined);
  }

  useEffect(() => { reload().catch((err) => setError(err.message)); }, [id]);

  if (!item) return <p>{error ?? "Loading review…"}</p>;
  const extracted = item.extraction?.result?.fields ?? [];
  const original = (name: string) => extracted.find((field: any) => field.name === name)?.value;
  const selectedParty = links.find((link) => link.targetType === "party")?.targetId ?? partyId;
  const exactFile = (item.duplicates ?? []).find((dup: any) => dup.kind === "exact_file" && dup.vaultDocumentId);

  function approveBody() {
    const action: any = { type: actionType };
    if (actionType === "record_expense") {
      action.expense = {
        holdingEntityId: item.holdingEntityId,
        vendorPartyId: selectedParty || undefined,
        accountId,
        amountCents: Number(amountCents),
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
        amountCents: Number(amountCents),
        paymentDate,
        method,
        reference: reference || undefined,
        currency: "CAD",
      };
    }
    if (actionType === "link_existing_ledger") {
      action.ledgerType = ledgerType;
      action.ledgerId = ledgerId;
    }
    if (actionType === "link_existing_document") {
      action.existingDocumentId = existingDocumentId || exactFile?.vaultDocumentId;
    }
    return {
      expectedVersion: item.version,
      title,
      category,
      documentDate: documentDate || null,
      reference: reference || null,
      metadata: { amountCents: amountCents ? Number(amountCents) : undefined, currency: "CAD" },
      links,
      action,
      duplicateOverrideReason: overrideReason || undefined,
    };
  }

  async function saveDraft() {
    try {
      await api.patch(`/api/v1/triage/${id}`, {
        expectedVersion: item.version,
        selectedCategory: category,
        draft: { title, documentDate, reference, amountCents },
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
      <Stepper steps={STEPS} current={step}>
        {step === 0 ? (
          <div className="review-layout">
            <div className="mobile-only row">
              <button type="button" onClick={() => setMobileTab("file")}>File</button>
              <button type="button" onClick={() => setMobileTab("fields")}>Fields</button>
            </div>
            <div className={mobileTab === "fields" ? "review-file mobile-hide" : "review-file"}>
              <FilePreview accessPath={`/api/v1/triage/${id}/file-access`} contentType={item.contentType} />
            </div>
            <div className={mobileTab === "file" ? "stack mobile-hide" : "stack"}>
              <label>Title<input value={title} onChange={(event) => setTitle(event.target.value)} /></label>
              <label>Document date<input value={documentDate} onChange={(event) => setDocumentDate(event.target.value)} /></label>
              {original("documentDate") && original("documentDate") !== documentDate ? <p className="muted">Extracted value: {original("documentDate")}</p> : null}
              <label>Reference<input value={reference} onChange={(event) => setReference(event.target.value)} /></label>
              {original("reference") && original("reference") !== reference ? <p className="muted">Extracted value: {original("reference")}</p> : null}
              <label>Amount (cents)<input value={amountCents} onChange={(event) => setAmountCents(event.target.value)} /></label>
              {!original("amountCents") ? <p className="muted">Amount was missing from extraction</p> : null}
              <button type="button" onClick={() => void saveDraft()}>Save draft and return to inbox</button>
              <button type="button" className="primary" onClick={() => setStep(1)}>Continue</button>
            </div>
          </div>
        ) : null}
        {step === 1 ? (
          <div className="stack">
            <label>
              Category
              <select value={category} onChange={(event) => setCategory(event.target.value)}>
                {["cheque", "receipt", "vendor_invoice", "bank_statement", "lease", "coi", "inspection_maintenance", "correspondence", "other"].map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
            </label>
            <p>Suggested records are not applied until you select them.</p>
            <ul>
              {(item.suggestedLinks ?? []).map((link: any) => (
                <li key={`${link.targetType}-${link.targetId}`}>
                  {link.label} — {link.explanation}{" "}
                  <button type="button" onClick={() => setLinks((current) => current.some((entry) => entry.targetId === link.targetId) ? current : [...current, link])}>Select</button>
                </li>
              ))}
            </ul>
            <p>Selected: {links.map((link) => link.label ?? link.targetId).join(", ") || "Holding Entity if none chosen"}</p>
            {category === "lease" ? <p>Extracted lease terms are informational. Use the Agreement workflow to amend terms. <Link to="/agreements">Open Agreements</Link></p> : null}
            <button type="button" onClick={() => setStep(0)}>Back</button>
            <button type="button" className="primary" onClick={() => setStep(2)}>Continue</button>
          </div>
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
              ...(exactFile ? [["link_existing_document", "Link to the existing Vault document"]] : []),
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
                <label>Expense date<input value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} /></label>
                <label className="row"><input type="checkbox" checked={paidNow} onChange={(event) => setPaidNow(event.target.checked)} /> Paid now</label>
                {!paidNow ? <label>Due date<input value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label> : null}
              </div>
            ) : null}
            {actionType === "log_payment" ? (
              <div className="stack">
                <label>Agreement
                  <select value={agreementId} onChange={(event) => {
                    setAgreementId(event.target.value);
                    const agreement = agreements.find((entry) => entry.id === event.target.value);
                    setPartyId(agreement?.parties?.[0]?.id ?? selectedParty);
                  }}>
                    <option value="">Select agreement</option>
                    {agreements.map((agreement) => <option key={agreement.id} value={agreement.id}>{agreement.code}</option>)}
                  </select>
                </label>
                <label>Payment date<input value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} /></label>
                <label>Method
                  <select value={method} onChange={(event) => setMethod(event.target.value)}>
                    <option value="cheque">Cheque</option>
                    <option value="eft">EFT</option>
                    <option value="cash">Cash</option>
                  </select>
                </label>
              </div>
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
                      <option key={row.id} value={row.id}>{row.reference ?? row.id} · {row.amountCents}</option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
            {actionType === "link_existing_document" ? (
              <label>Existing document ID<input value={existingDocumentId || exactFile?.vaultDocumentId || ""} onChange={(event) => setExistingDocumentId(event.target.value)} /></label>
            ) : null}
            <button type="button" onClick={() => setStep(1)}>Back</button>
            <button type="button" className="primary" onClick={() => void loadPreview()}>Preview approval</button>
          </div>
        ) : null}
        {step === 3 ? (
          <div className="stack">
            <p>
              File this {category.replaceAll("_", " ")} in the Document Vault
              {links[0] ? `, link it to ${links[0].label ?? links[0].targetId}` : ""}
              {actionType === "record_expense" ? `, and record an expense of CAD ${(Number(amountCents) / 100).toFixed(2)}` : ""}
              {actionType === "log_payment" ? `, and log a payment of CAD ${(Number(amountCents) / 100).toFixed(2)}` : ""}.
            </p>
            {preview?.createsLedgerEntry ? (
              <ul>{(preview.ledgerPreview?.lines ?? []).map((line: any, index: number) => (
                <li key={index}>{line.accountCode ?? line.accountId}: debit {line.debitCents} / credit {line.creditCents}</li>
              ))}</ul>
            ) : <p>No Ledger entries will be created.</p>}
            {(preview?.duplicates ?? []).length ? (
              <div>
                <p>Duplicate warnings</p>
                <ul>{preview.duplicates.map((dup: any, index: number) => <li key={index}>{dup.kind}: {dup.title}</li>)}</ul>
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
            <button type="button" onClick={() => navigate("/vault?section=triage")}>Review next file</button>
          </div>
        ) : null}
      </Stepper>
      {item.reviewState === "awaiting_review" ? (
        <div className="stack">
          <label>Reject reason<input value={rejectReason} onChange={(event) => setRejectReason(event.target.value)} /></label>
          <button type="button" onClick={async () => {
            await api.post(`/api/v1/triage/${id}/reject`, { expectedVersion: item.version, reason: rejectReason || "Rejected" });
            navigate("/vault?section=rejected");
          }}>Reject file</button>
          <p>The file will not be added to the Vault.</p>
        </div>
      ) : null}
      {item.reviewState === "rejected" && user.role !== "viewer" ? (
        <button type="button" onClick={() => api.post(`/api/v1/triage/${id}/restore`, { expectedVersion: item.version }).then(reload)}>Restore to inbox</button>
      ) : null}
    </section>
  );
}
