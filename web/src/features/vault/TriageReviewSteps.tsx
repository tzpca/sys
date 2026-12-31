import { Link } from "react-router-dom";
import { FilePreview } from "./FilePreview";
import { MoneyField } from "../../components/MoneyField";

export function TriageDetailsStep({
  id,
  contentType,
  mobileTab,
  title,
  documentDate,
  reference,
  amountCents,
  original,
  onMobileTab,
  onTitle,
  onDocumentDate,
  onReference,
  onAmountCents,
  onSaveDraft,
  onContinue,
}: {
  id: string;
  contentType: string;
  mobileTab: "file" | "fields";
  title: string;
  documentDate: string;
  reference: string;
  amountCents: string;
  original: (name: string) => string | undefined;
  onMobileTab: (tab: "file" | "fields") => void;
  onTitle: (value: string) => void;
  onDocumentDate: (value: string) => void;
  onReference: (value: string) => void;
  onAmountCents: (value: string) => void;
  onSaveDraft: () => void;
  onContinue: () => void;
}) {
  return (
    <div className="review-layout">
      <div className="mobile-only row">
        <button type="button" onClick={() => onMobileTab("file")}>File</button>
        <button type="button" onClick={() => onMobileTab("fields")}>Fields</button>
      </div>
      <div className={mobileTab === "fields" ? "review-file mobile-hide" : "review-file"}>
        <FilePreview accessPath={`/api/v1/triage/${id}/file-access`} contentType={contentType} />
      </div>
      <div className={mobileTab === "file" ? "stack mobile-hide" : "stack"}>
        <label>Title<input value={title} onChange={(event) => onTitle(event.target.value)} /></label>
        <label>Document date<input type="date" value={documentDate} onChange={(event) => onDocumentDate(event.target.value)} /></label>
        {original("documentDate") && original("documentDate") !== documentDate ? <p className="muted">Extracted value: {original("documentDate")}</p> : null}
        <label>Reference<input value={reference} onChange={(event) => onReference(event.target.value)} /></label>
        {original("reference") && original("reference") !== reference ? <p className="muted">Extracted value: {original("reference")}</p> : null}
        <MoneyField label="Amount" value={amountCents} onChange={onAmountCents} />
        {!original("amountCents") ? <p className="muted">Amount was missing from extraction</p> : null}
        <button type="button" onClick={onSaveDraft}>Save draft and return to inbox</button>
        <button type="button" className="primary" onClick={onContinue}>Continue</button>
      </div>
    </div>
  );
}

export function TriageLinksStep({
  category,
  suggestedLinks,
  links,
  onCategory,
  onSelect,
  onBack,
  onContinue,
}: {
  category: string;
  suggestedLinks: any[];
  links: Array<{ targetType: string; targetId: string; label?: string }>;
  onCategory: (value: string) => void;
  onSelect: (link: any) => void;
  onBack: () => void;
  onContinue: () => void;
}) {
  return (
    <div className="stack">
      <label>
        Category
        <select value={category} onChange={(event) => onCategory(event.target.value)}>
          {["cheque", "receipt", "vendor_invoice", "bank_statement", "lease", "coi", "inspection_maintenance", "correspondence", "other"].map((value) => (
            <option key={value} value={value}>{value === "vendor_invoice" ? "Vendor invoice" : value === "bank_statement" ? "Bank statement" : value === "coi" ? "Insurance certificate" : value === "inspection_maintenance" ? "Inspection / maintenance" : value.charAt(0).toUpperCase() + value.slice(1)}</option>
          ))}
        </select>
      </label>
      <p>Suggested records are not applied until you select them.</p>
      <ul>
        {suggestedLinks.map((link: any) => (
          <li key={`${link.targetType}-${link.targetId}`}>
            {link.label} — {link.explanation}{" "}
            <button type="button" onClick={() => onSelect(link)}>Select</button>
          </li>
        ))}
      </ul>
      <p>Selected: {links.map((link) => link.label ?? link.targetId).join(", ") || "Holding Entity if none chosen"}</p>
      {category === "lease" ? <p>Extracted lease terms are informational. Use the Agreement workflow to amend terms. <Link to="/agreements">Open Agreements</Link></p> : null}
      <button type="button" onClick={onBack}>Back</button>
      <button type="button" className="primary" onClick={onContinue}>Continue</button>
    </div>
  );
}
