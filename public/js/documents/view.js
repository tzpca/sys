import { api, query } from "../api.js";
import { el, field, option } from "../dom.js";
import { renderPreview } from "./preview.js";
import { renderReviewQueue } from "./review.js";

const CATEGORIES = ["cheque", "lease", "receipt", "invoice", "coi", "other"];
const TARGET_TYPES = ["entity", "property", "space", "lease", "payment", "expense"];
const MAX_BYTES = 10 * 1024 * 1024;

export async function renderDocuments(main) {
  main.append(el("h1", { text: "Documents" }));
  const uploadError = el("div");
  main.append(uploadError);
  await renderUploadForm(main, uploadError);
  await renderFilters(main);
  const listBox = el("div", { id: "document-list" });
  const detail = el("div", { id: "document-detail" });
  main.append(listBox, detail);
  const reviewSection = el("section", { className: "panel review-queue" });
  main.append(reviewSection);
  await renderReviewQueue(reviewSection, { onChanged: () => refreshNavBadge() });
  await loadDocuments(listBox, detail);
  await refreshNavBadge();
}

export async function appendAgreementDocuments(main, leaseId) {
  const section = el("section", { className: "panel" }, [el("h2", { text: "Linked documents" })]);
  main.append(section);
  try {
    const documents = await api(`/api/v1/documents${query({ targetType: "lease", targetId: leaseId })}`);
    if (!documents.length) {
      section.append(el("p", { className: "muted", text: "No documents linked to this agreement." }));
      return;
    }
    const list = el("ul");
    for (const documentRecord of documents) {
      const item = el("li");
      item.append(
        el("a", {
          href: "#/documents",
          text: `${documentRecord.title || documentRecord.originalFilename} · ${documentRecord.category.toUpperCase()}`,
        }),
      );
      list.append(item);
    }
    section.append(list);
  } catch (error) {
    showError(section, error);
  }
}

export async function refreshNavBadge() {
  const link = document.querySelector('nav a[href="#/documents"]');
  if (!link) {
    return;
  }
  try {
    const pending = await api("/api/v1/review-queue?status=pending");
    link.textContent = pending.length > 0 ? `Documents (${pending.length} pending)` : "Documents";
  } catch {
    link.textContent = "Documents";
  }
}

async function renderUploadForm(main, errorBox) {
  const form = el("form", { className: "stack panel" });
  const fileInput = el("input", { id: "document-file", type: "file", required: true });
  const category = el(
    "select",
    { id: "document-category" },
    CATEGORIES.map((value) => option(value, value)),
  );
  const title = el("input", { id: "document-title" });
  const notes = el("textarea", { id: "document-notes" });
  const attachType = el("select", { id: "document-attach-type" }, [option("", "None"), ...TARGET_TYPES.map((value) => option(value, value))]);
  const attachTarget = el("select", { id: "document-attach-target" }, [option("", "Select a record")]);
  const scan = el("input", { id: "document-scan", type: "checkbox" });
  form.append(
    el("h2", { text: "Upload" }),
    field("document-file", "File", fileInput),
    field("document-category", "Category", category),
    field("document-title", "Title", title),
    field("document-notes", "Notes", notes),
    field("document-attach-type", "Attach to", attachType),
    field("document-attach-target", "Target", attachTarget),
    el("div", { className: "field" }, [el("label", { for: "document-scan", text: "Scan on upload" }), scan]),
    el("button", { type: "submit", text: "Upload" }),
  );
  attachType.addEventListener("change", () => fillTargets(attachType.value, attachTarget));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        throw new Error("Choose a file to upload.");
      }
      if (file.size > MAX_BYTES) {
        throw new Error("File is larger than 10 MB.");
      }
      const mimeType = file.type || guessMime(file.name);
      const contentBase64 = await fileToBase64(file);
      const body = {
        fileName: file.name,
        mimeType,
        contentBase64,
        category: category.value,
        title: title.value || null,
        notes: notes.value || null,
        autoScan: scan.checked,
      };
      if (attachType.value && attachTarget.value) {
        body.attachments = [{ targetType: attachType.value, targetId: attachTarget.value }];
      }
      await api("/api/v1/documents", { method: "POST", body });
      location.hash = "#/documents";
      location.reload();
    } catch (error) {
      showError(errorBox, error);
    }
  });
  main.append(form);
}

async function renderFilters(main) {
  const search = el("input", { id: "document-search", type: "search" });
  const category = el("select", { id: "document-filter-category" }, [option("", "All categories"), ...CATEGORIES.map((value) => option(value, value))]);
  const targetType = el("select", { id: "document-filter-type" }, [option("", "Any target"), ...TARGET_TYPES.map((value) => option(value, value))]);
  const targetId = el("select", { id: "document-filter-target" }, [option("", "Any record")]);
  const apply = el("button", { type: "button", text: "Search" });
  targetType.addEventListener("change", () => fillTargets(targetType.value, targetId));
  apply.addEventListener("click", async () => {
    const listBox = document.getElementById("document-list");
    const detail = document.getElementById("document-detail");
    if (listBox && detail) {
      await loadDocuments(listBox, detail);
    }
  });
  main.append(
    el("div", { className: "filter-bar panel" }, [
      field("document-search", "Search documents", search),
      field("document-filter-category", "Category", category),
      field("document-filter-type", "Attached to", targetType),
      field("document-filter-target", "Target", targetId),
      apply,
    ]),
  );
}

async function loadDocuments(listBox, detail) {
  while (listBox.firstChild) {
    listBox.removeChild(listBox.firstChild);
  }
  const q = document.getElementById("document-search")?.value;
  const category = document.getElementById("document-filter-category")?.value;
  const targetType = document.getElementById("document-filter-type")?.value;
  const targetId = document.getElementById("document-filter-target")?.value;
  try {
    const documents = await api(`/api/v1/documents${query({ q, category, targetType, targetId: targetType ? targetId : "" })}`);
    if (!documents.length) {
      listBox.append(el("p", { className: "muted", text: "No documents yet." }));
      return;
    }
    const wrap = el("div", { className: "document-rows" });
    for (const documentRecord of documents) {
      wrap.append(await renderDocumentRow(documentRecord, detail));
    }
    listBox.append(wrap);
  } catch (error) {
    showError(listBox, error);
  }
}

async function renderDocumentRow(documentRecord, detail) {
  const row = el("article", { className: "panel document-row" });
  const chips = el("div", { className: "chip-row" });
  for (const link of documentRecord.attachments) {
    const chip = el("span", { className: "badge attachment-chip" });
    chip.append(document.createTextNode(await attachmentLabel(link)));
    const detach = el("button", { type: "button", text: "Detach" });
    detach.addEventListener("click", async () => {
      await api(`/api/v1/documents/${documentRecord.id}/links/${link.id}`, { method: "DELETE" });
      location.reload();
    });
    chip.append(detach);
    chips.append(chip);
  }
  const previewBtn = el("button", { type: "button", text: "Preview" });
  const downloadBtn = el("a", { className: "button-link", href: `/api/v1/documents/${documentRecord.id}/content?download=1`, text: "Download" });
  const attachBtn = el("button", { type: "button", text: "Attach" });
  const scanBtn = el("button", { type: "button", text: "Scan (OCR)" });
  previewBtn.addEventListener("click", () => openDetail(detail, documentRecord));
  attachBtn.addEventListener("click", () => openAttach(detail, documentRecord));
  scanBtn.addEventListener("click", async () => {
    try {
      await api(`/api/v1/documents/${documentRecord.id}/scan`, { method: "POST", body: {} });
      location.reload();
    } catch (error) {
      showError(row, error);
    }
  });
  row.append(
    el("h3", { text: documentRecord.title || documentRecord.originalFilename }),
    el("p", { text: documentRecord.originalFilename }),
    el("p", {}, [el("span", { className: "badge", text: documentRecord.category.toUpperCase() })]),
    el("p", { text: `${formatSize(documentRecord.sizeBytes)} · ${documentRecord.createdAt.slice(0, 10)}` }),
    chips,
    el("div", { className: "row-actions" }, [previewBtn, downloadBtn, attachBtn, scanBtn]),
  );
  return row;
}

async function openDetail(detail, documentRecord) {
  while (detail.firstChild) {
    detail.removeChild(detail.firstChild);
  }
  const layout = el("div", { className: "document-split" });
  const preview = el("section", { className: "panel document-preview" });
  const meta = el("section", { className: "panel" }, [
    el("h3", { text: "Metadata" }),
    el("p", { text: `Filename: ${documentRecord.originalFilename}` }),
    el("p", { text: `Category: ${documentRecord.category.toUpperCase()}` }),
    el("p", { text: documentRecord.notes || "No notes." }),
  ]);
  layout.append(preview, meta);
  detail.append(layout);
  detail.scrollIntoView({ block: "start" });
  await renderPreview(preview, documentRecord);
}

async function openAttach(detail, documentRecord) {
  while (detail.firstChild) {
    detail.removeChild(detail.firstChild);
  }
  const typeSelect = el("select", { id: "attach-type" }, TARGET_TYPES.map((value) => option(value, value)));
  const targetSelect = el("select", { id: "attach-target" });
  const button = el("button", { type: "button", text: "Attach" });
  const panel = el("section", { className: "panel stack" }, [
    el("h3", { text: "Attach" }),
    field("attach-type", "Attach to", typeSelect),
    field("attach-target", "Target", targetSelect),
    button,
  ]);
  typeSelect.addEventListener("change", () => fillTargets(typeSelect.value, targetSelect));
  await fillTargets(typeSelect.value, targetSelect);
  button.addEventListener("click", async () => {
    try {
      await api(`/api/v1/documents/${documentRecord.id}/links`, {
        method: "POST",
        body: { targetType: typeSelect.value, targetId: targetSelect.value },
      });
      location.reload();
    } catch (error) {
      showError(panel, error);
    }
  });
  detail.append(panel);
}

async function fillTargets(targetType, select) {
  while (select.firstChild) {
    select.removeChild(select.firstChild);
  }
  if (!targetType) {
    select.append(option("", "Any record"));
    return;
  }
  const path =
    targetType === "entity"
      ? "/api/v1/entities"
      : targetType === "property"
        ? "/api/v1/properties"
        : targetType === "space"
          ? "/api/v1/spaces?includeRetired=true"
          : targetType === "lease"
            ? "/api/v1/leases"
            : targetType === "payment"
              ? "/api/v1/payments"
              : "/api/v1/expenses";
  const rows = await api(path);
  if (!rows.length) {
    select.append(option("", "No records"));
    return;
  }
  for (const row of rows) {
    select.append(option(row.id, targetLabel(targetType, row)));
  }
}

async function attachmentLabel(link) {
  try {
    if (link.targetType === "lease") {
      const lease = await api(`/api/v1/leases/${link.targetId}`);
      const tenant = await api(`/api/v1/tenants/${lease.tenantId}`);
      return `Lease · ${tenant.name}`;
    }
    if (link.targetType === "property") {
      const property = await api(`/api/v1/properties/${link.targetId}`);
      return `Property · ${property.name}`;
    }
    if (link.targetType === "entity") {
      const entity = await api(`/api/v1/entities/${link.targetId}`);
      return `Entity · ${entity.name}`;
    }
    if (link.targetType === "space") {
      const space = await api(`/api/v1/spaces/${link.targetId}`);
      return `Space · ${space.name}`;
    }
    if (link.targetType === "payment") {
      return `Payment · ${link.targetId.slice(0, 8)}`;
    }
    return `Expense · ${link.targetId.slice(0, 8)}`;
  } catch {
    return `${link.targetType} · ${link.targetId.slice(0, 8)}`;
  }
}

function targetLabel(targetType, row) {
  if (targetType === "lease") {
    return `Lease · ${row.startDate}`;
  }
  if (targetType === "payment") {
    return `Payment · ${row.dueDate} · ${row.reference || row.id.slice(0, 8)}`;
  }
  if (targetType === "expense") {
    return `Expense · ${row.incurredDate} · ${row.vendorName || row.category}`;
  }
  return row.name || row.id;
}

function formatSize(bytes) {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

function guessMime(name) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".pdf")) return "application/pdf";
  return "text/plain";
}

async function fileToBase64(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function showError(container, error) {
  const message = error && error.message ? error.message : "Request failed.";
  for (const existing of [...container.querySelectorAll(".error")]) {
    existing.remove();
  }
  container.insertBefore(el("p", { className: "error", role: "alert", text: message }), container.firstChild);
}
