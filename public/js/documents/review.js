import { api } from "../api.js";
import { el, field, option } from "../dom.js";
import { parseCentsInput } from "../format.js";
import { renderPreview } from "./preview.js";

const ACTION_LABELS = {
  post_payment: "Post Received Payment",
  create_expense: "Create Expense",
  update_lease_coi: "Update Lease / COI Metadata",
};

export async function renderReviewQueue(section, { onChanged }) {
  section.append(el("h2", { text: "Intake Review Queue" }));
  const statusSelect = el("select", { id: "review-status-filter" }, [
    option("pending", "Pending", true),
    option("confirmed", "Confirmed"),
    option("rejected", "Rejected"),
    option("all", "All"),
  ]);
  const apply = el("button", { type: "button", text: "Apply" });
  const listBox = el("div", { className: "review-list" });
  const detail = el("div", { className: "review-detail" });
  section.append(
    el("div", { className: "filter-bar panel" }, [field("review-status-filter", "Status", statusSelect), apply]),
    listBox,
    detail,
  );

  async function load() {
    while (listBox.firstChild) {
      listBox.removeChild(listBox.firstChild);
    }
    while (detail.firstChild) {
      detail.removeChild(detail.firstChild);
    }
    try {
      const items = await api(`/api/v1/review-queue?status=${encodeURIComponent(statusSelect.value)}`);
      if (!items.length) {
        listBox.append(el("p", { className: "muted", text: "No review items." }));
        return;
      }
      const table = el("table", {}, [
        el("thead", {}, [
          el("tr", {}, [
            el("th", { text: "Document" }),
            el("th", { text: "Suggested action" }),
            el("th", { text: "Provider" }),
            el("th", { text: "Created" }),
            el("th", { text: "Status" }),
          ]),
        ]),
      ]);
      const body = el("tbody");
      for (const item of items) {
        const row = el("tr", { className: "clickable", tabindex: "0" }, [
          el("td", { text: item.document.title || item.document.originalFilename }),
          el("td", { text: ACTION_LABELS[item.suggestedAction] ?? item.suggestedAction }),
          el("td", { text: item.providerName }),
          el("td", { text: item.createdAt.slice(0, 10) }),
          el("td", {}, [el("span", { className: "badge", text: item.status.toUpperCase() })]),
        ]);
        const open = () => openReview(item.id);
        row.addEventListener("click", open);
        row.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open();
          }
        });
        body.append(row);
      }
      table.append(body);
      listBox.append(el("div", { className: "table-wrap" }, [table]));
    } catch (error) {
      showError(listBox, error);
    }
  }

  async function openReview(id) {
    while (detail.firstChild) {
      detail.removeChild(detail.firstChild);
    }
    try {
      const item = await api(`/api/v1/review-queue/${id}`);
      const documentRecord = await api(`/api/v1/documents/${item.documentId}`);
      const layout = el("div", { className: "document-split" });
      const preview = el("section", { className: "panel document-preview" });
      const formPanel = el("section", { className: "panel" });
      layout.append(preview, formPanel);
      detail.append(el("h3", { text: "Review & Confirm" }), layout);
      detail.scrollIntoView({ block: "start" });
      await renderPreview(preview, documentRecord);
      await renderReviewForm(formPanel, item, async () => {
        await load();
        if (onChanged) {
          await onChanged();
        }
      });
    } catch (error) {
      showError(detail, error);
    }
  }

  apply.addEventListener("click", load);
  await load();
}

async function renderReviewForm(panel, item, onDone) {
  const fields = item.extractedFields || {};
  const actionSelect = el("select", { id: "review-action" }, [
    option("post_payment", "Post Received Payment", item.suggestedAction === "post_payment"),
    option("create_expense", "Create Expense", item.suggestedAction === "create_expense"),
    option("update_lease_coi", "Update Lease / COI Metadata", item.suggestedAction === "update_lease_coi"),
  ]);
  const fieldsBox = el("div", { className: "stack" });
  const errorBox = el("div");
  const resultBox = el("div");
  const confirmBtn = el("button", { type: "button", text: "Confirm & Apply" });
  const rejectBtn = el("button", { type: "button", text: "Reject" });
  panel.append(
    el("p", {}, [el("span", { className: "badge", text: item.status.toUpperCase() })]),
    field("review-action", "Action", actionSelect),
    fieldsBox,
    errorBox,
    resultBox,
    el("div", { className: "row-actions" }, [confirmBtn, rejectBtn]),
  );

  const [leases, entities, properties, spaces] = await Promise.all([
    api("/api/v1/leases"),
    api("/api/v1/entities"),
    api("/api/v1/properties"),
    api("/api/v1/spaces?includeRetired=true"),
  ]);
  const tenants = await api("/api/v1/tenants");
  const tenantsById = new Map(tenants.map((tenant) => [tenant.id, tenant]));

  function leaseOptions(select) {
    for (const lease of leases) {
      const tenant = tenantsById.get(lease.tenantId);
      select.append(option(lease.id, `${tenant ? tenant.name : "Lease"} · ${lease.startDate}`));
    }
  }

  function renderFields() {
    while (fieldsBox.firstChild) {
      fieldsBox.removeChild(fieldsBox.firstChild);
    }
    if (actionSelect.value === "post_payment") {
      const leaseSelect = el("select", { id: "review-lease" });
      leaseOptions(leaseSelect);
      if (fields.payer) {
        const match = leases.find((lease) => (tenantsById.get(lease.tenantId)?.name ?? "") === fields.payer);
        if (match) {
          leaseSelect.value = match.id;
        }
      }
      fieldsBox.append(
        field("review-lease", "Lease", leaseSelect),
        field("review-amount", "Amount (cents)", el("input", { id: "review-amount", inputmode: "numeric", value: centsValue(fields.amountCents) })),
        field("review-currency", "Currency", el("input", { id: "review-currency", value: "CAD" })),
        field("review-received", "Received date", el("input", { id: "review-received", type: "date", value: fields.date || "" })),
        field(
          "review-method",
          "Method",
          el("select", { id: "review-method" }, [
            option("cheque", "Cheque", true),
            option("etransfer", "E-transfer"),
            option("cash", "Cash"),
            option("bank_transfer", "Bank transfer"),
            option("other", "Other"),
          ]),
        ),
        field(
          "review-reference",
          "Reference / cheque number",
          el("input", { id: "review-reference", value: fields.chequeNumber || fields.memo || "" }),
        ),
        field("review-payer", "Payer", el("input", { id: "review-payer", value: fields.payer || "" })),
      );
      return;
    }
    if (actionSelect.value === "create_expense") {
      const scopeType = el("select", { id: "review-scope-type" }, [
        option("entity", "Entity"),
        option("property", "Property", true),
        option("space", "Space"),
      ]);
      const scopeId = el("select", { id: "review-scope-id" });
      function refreshScope() {
        while (scopeId.firstChild) {
          scopeId.removeChild(scopeId.firstChild);
        }
        const source = scopeType.value === "entity" ? entities : scopeType.value === "property" ? properties : spaces;
        for (const item of source) {
          scopeId.append(option(item.id, item.name));
        }
      }
      scopeType.addEventListener("change", refreshScope);
      refreshScope();
      const category = el("select", { id: "review-category" }, [
        option("utilities", "Utilities", fields.categoryHint === "utilities"),
        option("maintenance", "Maintenance", fields.categoryHint === "maintenance"),
        option("property_tax", "Property tax", fields.categoryHint === "property_tax"),
        option("insurance", "Insurance", fields.categoryHint === "insurance"),
        option("other", "Other", !fields.categoryHint || fields.categoryHint === "other"),
      ]);
      fieldsBox.append(
        field("review-scope-type", "Scope", scopeType),
        field("review-scope-id", "Scope record", scopeId),
        field("review-vendor", "Vendor", el("input", { id: "review-vendor", value: fields.vendorName || "" })),
        field("review-category", "Category", category),
        field(
          "review-classification",
          "Classification",
          el("select", { id: "review-classification" }, [option("operating", "Operating", true), option("capital", "Capital")]),
        ),
        field(
          "review-frequency",
          "Frequency",
          el("select", { id: "review-frequency" }, [option("one_off", "One-off", true), option("recurring", "Recurring")]),
        ),
        field("review-amount", "Amount (cents)", el("input", { id: "review-amount", inputmode: "numeric", value: centsValue(fields.totalCents ?? fields.amountCents) })),
        field("review-currency", "Currency", el("input", { id: "review-currency", value: "CAD" })),
        field("review-incurred", "Incurred date", el("input", { id: "review-incurred", type: "date", value: fields.date || "" })),
        field("review-tax", "Tax (cents)", el("input", { id: "review-tax", inputmode: "numeric", value: centsValue(fields.taxCents) })),
      );
      return;
    }
    const leaseSelect = el("select", { id: "review-lease" });
    leaseOptions(leaseSelect);
    fieldsBox.append(
      field("review-lease", "Lease", leaseSelect),
      field("review-insurer", "Insurer", el("input", { id: "review-insurer", value: fields.insurerName || "" })),
      field("review-policy", "Policy reference", el("input", { id: "review-policy", value: fields.policyNumber || "" })),
      field("review-expiry", "Expiry date", el("input", { id: "review-expiry", type: "date", value: fields.expiryDate || "" })),
      field("review-start", "Start date", el("input", { id: "review-start", type: "date", value: fields.startDate || "" })),
      field("review-end", "End date", el("input", { id: "review-end", type: "date" })),
      field("review-renewal", "Renewal notice days", el("input", { id: "review-renewal", inputmode: "numeric", value: fields.noticeDays ?? "" })),
      field("review-termination", "Termination notice days", el("input", { id: "review-termination", inputmode: "numeric" })),
      field("review-rent", "Monthly rent (cents)", el("input", { id: "review-rent", inputmode: "numeric", value: centsValue(fields.monthlyRentCents) })),
    );
  }

  function readFields() {
    if (actionSelect.value === "post_payment") {
      return {
        leaseId: document.getElementById("review-lease").value,
        amountCents: parseCentsInput(document.getElementById("review-amount").value),
        currency: document.getElementById("review-currency").value || "CAD",
        receivedDate: document.getElementById("review-received").value,
        method: document.getElementById("review-method").value,
        reference: document.getElementById("review-reference").value || null,
        payer: document.getElementById("review-payer").value || null,
      };
    }
    if (actionSelect.value === "create_expense") {
      const taxRaw = document.getElementById("review-tax").value;
      return {
        scopeType: document.getElementById("review-scope-type").value,
        scopeId: document.getElementById("review-scope-id").value,
        vendorName: document.getElementById("review-vendor").value || null,
        category: document.getElementById("review-category").value,
        classification: document.getElementById("review-classification").value,
        frequency: document.getElementById("review-frequency").value,
        amountCents: parseCentsInput(document.getElementById("review-amount").value),
        currency: document.getElementById("review-currency").value || "CAD",
        incurredDate: document.getElementById("review-incurred").value,
        taxCents: taxRaw ? parseCentsInput(taxRaw) : undefined,
      };
    }
    const payload = { leaseId: document.getElementById("review-lease").value };
    const insurer = document.getElementById("review-insurer").value;
    const expiry = document.getElementById("review-expiry").value;
    if (insurer || expiry) {
      payload.coi = {
        insurer,
        policyRef: document.getElementById("review-policy").value || null,
        expiryDate: expiry,
      };
    }
    const start = document.getElementById("review-start").value;
    const end = document.getElementById("review-end").value;
    const renewal = document.getElementById("review-renewal").value;
    const termination = document.getElementById("review-termination").value;
    const rent = document.getElementById("review-rent").value;
    if (start) payload.startDate = start;
    if (end) payload.endDate = end;
    if (renewal) payload.renewalNoticeDays = Number(renewal);
    if (termination) payload.terminationNoticeDays = Number(termination);
    if (rent) payload.monthlyRentCents = parseCentsInput(rent);
    return payload;
  }

  if (item.status !== "pending") {
    confirmBtn.disabled = true;
    rejectBtn.disabled = true;
  }

  actionSelect.addEventListener("change", renderFields);
  renderFields();

  confirmBtn.addEventListener("click", async () => {
    try {
      const result = await api(`/api/v1/review-queue/${item.id}/confirm`, {
        method: "POST",
        body: { action: actionSelect.value, fields: readFields() },
      });
      confirmBtn.disabled = true;
      rejectBtn.disabled = true;
      const record = result.appliedRecord;
      let message = "Confirmed";
      let href = "#/documents";
      if (result.item.appliedRecordType === "payment") {
        message = "Confirmed — payment recorded";
        href = `#/agreements/${record.leaseId}`;
      } else if (result.item.appliedRecordType === "expense") {
        message = "Confirmed — expense recorded";
        href = "#/expenses";
      } else if (result.item.appliedRecordType === "lease") {
        message = "Confirmed — lease metadata updated";
        href = `#/agreements/${record.id}`;
      }
      while (resultBox.firstChild) {
        resultBox.removeChild(resultBox.firstChild);
      }
      resultBox.append(el("p", {}, [document.createTextNode(`${message} `), el("a", { href, text: "Open record" })]));
      await onDone();
    } catch (error) {
      showError(errorBox, error);
    }
  });

  rejectBtn.addEventListener("click", async () => {
    try {
      await api(`/api/v1/review-queue/${item.id}/reject`, { method: "POST", body: {} });
      confirmBtn.disabled = true;
      rejectBtn.disabled = true;
      while (resultBox.firstChild) {
        resultBox.removeChild(resultBox.firstChild);
      }
      resultBox.append(el("p", { text: "Rejected" }));
      await onDone();
    } catch (error) {
      showError(errorBox, error);
    }
  });
}

function centsValue(value) {
  return Number.isInteger(value) ? String(value) : "";
}

function showError(container, error) {
  const message = error && error.message ? error.message : "Request failed.";
  for (const existing of [...container.querySelectorAll(".error")]) {
    existing.remove();
  }
  container.insertBefore(el("p", { className: "error", role: "alert", text: message }), container.firstChild);
}
