import { api, query } from "./api.js";
import { el, field, option } from "./dom.js";
import {
  DEPOSIT_STATUS_LABELS,
  LEASE_TYPE_LABELS,
  PAYMENT_METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
  REMINDER_LABELS,
  SPACE_TYPES,
  formatBps,
  formatMoney,
  parseCentsInput,
} from "./format.js";

function showError(container, error) {
  const message = error && error.message ? error.message : "Request failed.";
  for (const existing of [...container.querySelectorAll(".error")]) {
    existing.remove();
  }
  const alert = el("p", { className: "error", role: "alert", text: message });
  container.insertBefore(alert, container.firstChild);
  const submit = container.closest("form")?.querySelector("button[type=submit]");
  (submit ?? alert).scrollIntoView({ block: "nearest" });
}

function leaseLabel(lease, tenantsById) {
  const tenant = tenantsById.get(lease.tenantId);
  return `${tenant ? tenant.name : "Lease"} · ${lease.startDate}`;
}

function table(headers, rows) {
  const head = el(
    "tr",
    {},
    headers.map((header) => el("th", { text: header })),
  );
  return el("div", { className: "table-wrap" }, [el("table", {}, [el("thead", {}, [head]), el("tbody", {}, rows)])]);
}

function clickableRow(cells, onActivate) {
  const row = el(
    "tr",
    { className: "clickable", tabindex: "0" },
    cells.map((cell) => el("td", {}, [cell instanceof Node ? cell : String(cell)])),
  );
  row.addEventListener("click", onActivate);
  row.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate();
    }
  });
  return row;
}

export async function renderDashboard(main) {
  main.append(el("h1", { text: "Dashboard" }));
  const [entities, properties] = await Promise.all([api("/api/v1/entities"), api("/api/v1/properties")]);
  if (entities.length === 0) {
    main.append(el("p", { text: "No data yet. Add an entity to get started." }));
  }

  const entitySelect = el("select", { id: "filter-entity" }, [option("", "All entities")]);
  for (const entity of entities) {
    entitySelect.append(option(entity.id, entity.name));
  }
  const propertySelect = el("select", { id: "filter-property" }, [option("", "All properties")]);
  for (const property of properties) {
    propertySelect.append(option(property.id, property.name));
  }
  const typeSelect = el("select", { id: "filter-space-type" }, [option("", "All space types")]);
  for (const type of SPACE_TYPES) {
    typeSelect.append(option(type, type));
  }
  const fromInput = el("input", { id: "filter-from", type: "date" });
  const toInput = el("input", { id: "filter-to", type: "date" });
  const apply = el("button", { type: "button", text: "Apply" });
  const filters = el("div", { className: "filter-bar panel" }, [
    field("filter-entity", "Entity", entitySelect),
    field("filter-property", "Property", propertySelect),
    field("filter-space-type", "Space Type", typeSelect),
    field("filter-from", "From", fromInput),
    field("filter-to", "To", toInput),
    el("div", { className: "field" }, [el("span", { text: "\u00a0" }), apply]),
  ]);
  const results = el("div", { id: "dashboard-results" });
  main.append(filters, results);

  async function load() {
    while (results.firstChild) {
      results.removeChild(results.firstChild);
    }
    try {
      const data = await api(
        `/api/v1/dashboard${query({
          entityId: entitySelect.value,
          propertyId: propertySelect.value,
          spaceType: typeSelect.value,
          from: fromInput.value,
          to: toInput.value,
        })}`,
      );
      const cards = [
        ["Expected Rent", formatMoney(data.expectedRentCents, data.currency)],
        ["Received Rent", formatMoney(data.receivedRentCents, data.currency)],
        ["Total Expenses", formatMoney(data.totalExpensesCents, data.currency)],
        ["NOI", formatMoney(data.noiCents, data.currency)],
        ["Net Cash Flow", formatMoney(data.netCashFlowCents, data.currency)],
        ["Occupancy %", formatBps(data.occupancyRateBps)],
        ["Vacancy %", formatBps(data.vacancyRateBps)],
      ];
      results.append(
        el(
          "div",
          { className: "kpi-grid" },
          cards.map(([label, value]) => el("article", { className: "kpi-card" }, [el("h2", { text: label }), el("p", { text: value })])),
        ),
      );
      const reminderPanel = el("section", { className: "panel" }, [el("h2", { text: "Upcoming Reminders" })]);
      if (!data.upcomingReminders.length) {
        reminderPanel.append(el("p", { className: "muted", text: "No upcoming reminders." }));
      } else {
        const list = el("ul");
        for (const reminder of data.upcomingReminders) {
          const label = `${REMINDER_LABELS[reminder.type] ?? reminder.type}: ${reminder.message}`;
          const item = el("li");
          if (reminder.leaseId) {
            item.append(el("a", { href: `#/agreements/${reminder.leaseId}`, text: label }));
          } else {
            item.append(document.createTextNode(label));
          }
          list.append(item);
        }
        reminderPanel.append(list);
      }
      results.append(reminderPanel);
    } catch (error) {
      showError(results, error);
    }
  }

  apply.addEventListener("click", load);
  await load();
}

function spaceStatusBadge(space) {
  const wrap = el("span");
  wrap.append(el("span", { className: "badge", text: space.status === "retired" ? "Retired" : "Active" }));
  if (space.status === "retired" && space.effectiveTo) {
    wrap.append(document.createTextNode(` ${space.effectiveTo}`));
  }
  return wrap;
}

function openSpace(space) {
  if (!space.leases.length) {
    location.hash = `#/agreements/${space.id}`;
    return;
  }
  location.hash = `#/agreements/${space.leases[0].id}`;
}

function renderSpaceRows(space, depth, rows, onSplit) {
  const nameCell = el("span", { text: `${"— ".repeat(depth)}${space.name}` });
  const actions = el("div", { className: "row-actions" });
  if (space.status === "active") {
    const splitBtn = el("button", { type: "button", text: "Split" });
    splitBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      onSplit(space);
    });
    actions.append(splitBtn);
  }
  rows.push(
    clickableRow(
      [nameCell, space.description, space.spaceType, spaceStatusBadge(space), actions],
      () => openSpace(space),
    ),
  );
  for (const lease of space.leases) {
    rows.push(
      clickableRow(
        [`Lease agreement: ${lease.tenantName}`, lease.startDate, lease.endDate ?? "Open-ended", lease.status, ""],
        () => {
          location.hash = `#/agreements/${lease.id}`;
        },
      ),
    );
  }
  for (const child of space.children) {
    renderSpaceRows(child, depth + 1, rows, onSplit);
  }
}

export async function renderHierarchy(main) {
  main.append(el("h1", { text: "Hierarchy" }));
  const entityError = el("div");
  const propertyError = el("div");
  const spaceError = el("div");
  const leaseError = el("div");

  const entityForm = el("form", { className: "stack panel" });
  const entityName = el("input", { id: "entity-name", name: "name", required: true });
  entityForm.append(el("h2", { text: "Add entity" }), field("entity-name", "Name", entityName), entityError, el("button", { type: "submit", text: "Create entity" }));
  entityForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/v1/entities", { method: "POST", body: { name: entityName.value } });
      location.reload();
    } catch (error) {
      showError(entityError, error);
    }
  });

  const propertyForm = el("form", { className: "stack panel" });
  const propertyEntity = el("select", { id: "property-entity" });
  const propertyName = el("input", { id: "property-name", required: true });
  const propertyType = el("select", { id: "property-type" }, SPACE_TYPES.map((type) => option(type, type)));
  propertyForm.append(
    el("h2", { text: "Add property" }),
    field("property-entity", "Entity", propertyEntity),
    field("property-name", "Name", propertyName),
    field("property-type", "Property type", propertyType),
    propertyError,
    el("button", { type: "submit", text: "Create property" }),
  );

  const spaceForm = el("form", { className: "stack panel" });
  const spaceProperty = el("select", { id: "space-property" });
  const spaceName = el("input", { id: "space-name", required: true });
  const spaceDescription = el("input", { id: "space-description" });
  const spaceType = el("select", { id: "space-type" }, [option("", "Default to property type"), ...SPACE_TYPES.map((type) => option(type, type))]);
  spaceForm.append(
    el("h2", { text: "Add space" }),
    field("space-property", "Property", spaceProperty),
    field("space-name", "Name", spaceName),
    field("space-description", "Description", spaceDescription),
    field("space-type", "Space type", spaceType),
    spaceError,
    el("button", { type: "submit", text: "Create space" }),
  );

  const leaseForm = el("form", { className: "stack panel" });
  const leaseTenant = el("select", { id: "lease-tenant" });
  const leaseSpaces = el("select", { id: "lease-spaces", multiple: true, size: "5" });
  const leaseType = el(
    "select",
    { id: "lease-type" },
    ["fixed", "month_to_month", "holdover"].map((value) => option(value, LEASE_TYPE_LABELS[value])),
  );
  const leaseRent = el("input", { id: "lease-rent", inputmode: "numeric", required: true });
  const leaseStart = el("input", { id: "lease-start", type: "date", required: true });
  const leaseEnd = el("input", { id: "lease-end", type: "date" });
  const leaseCam = el("input", { id: "lease-cam", type: "checkbox" });
  leaseForm.append(
    el("h2", { text: "Add lease" }),
    field("lease-tenant", "Tenant", leaseTenant),
    field("lease-spaces", "Spaces", leaseSpaces),
    field("lease-type", "Lease type", leaseType),
    field("lease-rent", "Monthly rent (cents)", leaseRent),
    field("lease-start", "Start date", leaseStart),
    field("lease-end", "End date", leaseEnd),
    el("div", { className: "field" }, [el("label", { for: "lease-cam", text: "CAM/NNN pass-through" }), leaseCam]),
    leaseError,
    el("button", { type: "submit", text: "Create lease" }),
  );

  const splitPanel = el("section", { className: "panel", hidden: true });
  const tableBox = el("div", { id: "hierarchy-table" });
  main.append(tableBox, splitPanel, entityForm, propertyForm, spaceForm, leaseForm);

  const [hierarchy, entities, properties, spaces, tenants] = await Promise.all([
    api("/api/v1/hierarchy"),
    api("/api/v1/entities"),
    api("/api/v1/properties"),
    api("/api/v1/spaces?includeRetired=false"),
    api("/api/v1/tenants"),
  ]);

  for (const entity of entities) {
    propertyEntity.append(option(entity.id, entity.name));
  }
  for (const property of properties) {
    spaceProperty.append(option(property.id, property.name));
  }
  for (const tenant of tenants) {
    leaseTenant.append(option(tenant.id, tenant.name));
  }
  for (const space of spaces) {
    leaseSpaces.append(option(space.id, space.name));
  }

  propertyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/v1/properties", {
        method: "POST",
        body: { entityId: propertyEntity.value, name: propertyName.value, propertyType: propertyType.value },
      });
      location.reload();
    } catch (error) {
      showError(propertyError, error);
    }
  });
  spaceForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const body = {
        propertyId: spaceProperty.value,
        name: spaceName.value,
        description: spaceDescription.value,
      };
      if (spaceType.value) {
        body.spaceType = spaceType.value;
      }
      await api("/api/v1/spaces", { method: "POST", body });
      location.reload();
    } catch (error) {
      showError(spaceError, error);
    }
  });
  leaseForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const spaceIds = [...leaseSpaces.selectedOptions].map((item) => item.value);
      await api("/api/v1/leases", {
        method: "POST",
        body: {
          tenantId: leaseTenant.value,
          spaceIds,
          leaseType: leaseType.value,
          monthlyRentCents: parseCentsInput(leaseRent.value),
          startDate: leaseStart.value,
          endDate: leaseEnd.value || null,
          camNnnPassThrough: leaseCam.checked,
        },
      });
      location.reload();
    } catch (error) {
      showError(leaseError, error);
    }
  });

  function openSplit(space) {
    splitPanel.hidden = false;
    while (splitPanel.firstChild) {
      splitPanel.removeChild(splitPanel.firstChild);
    }
    const dateInput = el("input", { id: "split-date", type: "date", required: true });
    const child1Name = el("input", { id: "split-child-1-name", required: true });
    const child1Desc = el("input", { id: "split-child-1-desc" });
    const child2Name = el("input", { id: "split-child-2-name", required: true });
    const child2Desc = el("input", { id: "split-child-2-desc" });
    const form = el("form", { className: "stack" }, [
      el("h2", { text: `Split ${space.name}` }),
      field("split-date", "Split date", dateInput),
      field("split-child-1-name", "Child 1 Name", child1Name),
      field("split-child-1-desc", "Child 1 Description", child1Desc),
      field("split-child-2-name", "Child 2 Name", child2Name),
      field("split-child-2-desc", "Child 2 Description", child2Desc),
      el("button", { type: "submit", text: "Split space" }),
    ]);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      try {
        await api(`/api/v1/spaces/${space.id}/split`, {
          method: "POST",
          body: {
            effectiveDate: dateInput.value,
            children: [
              { name: child1Name.value, description: child1Desc.value },
              { name: child2Name.value, description: child2Desc.value },
            ],
          },
        });
        location.reload();
      } catch (error) {
        if (error.status === 409) {
          showError(splitPanel, { message: "This space has an active lease and cannot be split." });
        } else {
          showError(splitPanel, error);
        }
      }
    });
    splitPanel.append(form);
    child1Name.placeholder = "South half";
  }

  const rows = [];
  for (const entity of hierarchy.entities) {
    rows.push(el("tr", {}, [el("td", { colspan: "5", text: `Entity: ${entity.name}` })]));
    for (const property of entity.properties) {
      rows.push(el("tr", {}, [el("td", { colspan: "5", text: `Property: ${property.name} (${property.propertyType})` })]));
      for (const space of property.spaces) {
        renderSpaceRows(space, 0, rows, openSplit);
      }
    }
  }
  if (!hierarchy.entities.length) {
    tableBox.append(el("p", { text: "No data yet. Add an entity to get started." }));
  } else {
    tableBox.append(table(["Name", "Description", "Type", "Status", "Actions"], rows));
  }
}

export async function renderAgreement(main, id) {
  main.append(el("h1", { text: "Agreement" }));
  try {
    const [leases, spaces] = await Promise.all([
      api("/api/v1/leases"),
      api("/api/v1/spaces?includeRetired=true"),
    ]);
    const lease = leases.find((item) => item.id === id);
    if (lease) {
      await renderLeaseDetail(main, lease);
      return;
    }
    const space = spaces.find((item) => item.id === id);
    if (!space) {
      main.append(el("p", { text: "Agreement not found." }));
      return;
    }
    const spaceLeases = leases.filter((item) => item.spaceIds.includes(space.id));
    if (!spaceLeases.length) {
      main.append(el("p", { text: "No agreement for this space." }));
      return;
    }
    if (spaceLeases.length === 1) {
      location.hash = `#/agreements/${spaceLeases[0].id}`;
      return;
    }
    main.append(el("h2", { text: space.name }), el("p", { text: "This space has several leases:" }));
    const list = el("ul");
    for (const item of spaceLeases) {
      list.append(el("li", {}, [el("a", { href: `#/agreements/${item.id}`, text: `Agreement ${item.startDate}` })]));
    }
    main.append(list);
  } catch (error) {
    showError(main, error);
  }
}

async function renderLeaseDetail(main, lease) {
  const [tenant, spaces, payments, deposits] = await Promise.all([
    api(`/api/v1/tenants/${lease.tenantId}`),
    Promise.all(lease.spaceIds.map((spaceId) => api(`/api/v1/spaces/${spaceId}`))),
    api(`/api/v1/payments${query({ leaseId: lease.id })}`),
    api(`/api/v1/deposits${query({ leaseId: lease.id })}`),
  ]);

  const tenantSection = el("section", { className: "panel" }, [
    el("h2", { text: "Tenant" }),
    el("p", { text: `${tenant.tenantType === "corporation" ? "Corporation" : "Individual"}: ${tenant.name}` }),
  ]);
  tenantSection.append(el("h3", { text: "Contacts" }));
  const contactList = el("ul");
  for (const contact of tenant.contacts) {
    contactList.append(el("li", { text: [contact.name, contact.role, contact.email, contact.phone].filter(Boolean).join(" · ") }));
  }
  if (!tenant.contacts.length) {
    contactList.append(el("li", { text: "None" }));
  }
  tenantSection.append(contactList);
  tenantSection.append(el("h3", { text: "Guarantors" }));
  const guarantorList = el("ul");
  for (const guarantor of tenant.guarantors) {
    guarantorList.append(el("li", { text: [guarantor.name, guarantor.email, guarantor.phone].filter(Boolean).join(" · ") }));
  }
  if (!tenant.guarantors.length) {
    guarantorList.append(el("li", { text: "None" }));
  }
  tenantSection.append(guarantorList);

  const spaceSection = el("section", { className: "panel" }, [el("h2", { text: "Covered spaces" })]);
  const spaceList = el("ul");
  for (const space of spaces) {
    const label = space.status === "retired" ? `${space.name} (Retired)` : space.name;
    spaceList.append(el("li", { text: `${label} — ${space.description}` }));
  }
  spaceSection.append(spaceList);

  const terms = el("section", { className: "panel" }, [
    el("h2", { text: "Lease terms" }),
    el("p", { text: `Type: ${LEASE_TYPE_LABELS[lease.leaseType] ?? lease.leaseType}` }),
    el("p", { text: `Start: ${lease.startDate}` }),
    el("p", { text: `End: ${lease.endDate ?? "Open-ended"}` }),
    el("p", { text: `Monthly rent: ${formatMoney(lease.monthlyRentCents, lease.currency)}` }),
    el("p", { text: `Renewal notice days: ${lease.renewalNoticeDays ?? "None"}` }),
    el("p", { text: `Termination notice days: ${lease.terminationNoticeDays ?? "None"}` }),
    el("p", { text: `CAM/NNN pass-through: ${lease.camNnnPassThrough ? "yes" : "no"}` }),
    el("h3", { text: "Scheduled rent escalations" }),
  ]);
  const escList = el("ul");
  for (const escalation of lease.escalations) {
    escList.append(el("li", { text: `${escalation.effectiveDate}: ${formatMoney(escalation.monthlyRentCents, lease.currency)}` }));
  }
  if (!lease.escalations.length) {
    escList.append(el("li", { text: "None" }));
  }
  terms.append(escList);

  const coiSection = el("section", { className: "panel" }, [el("h2", { text: "COI records" })]);
  const coiList = el("ul");
  for (const coi of lease.cois) {
    coiList.append(el("li", { text: `${coi.insurer} · ${coi.policyRef ?? "No policy reference"} · expires ${coi.expiryDate}` }));
  }
  if (!lease.cois.length) {
    coiList.append(el("li", { text: "None" }));
  }
  coiSection.append(coiList);

  const paymentRows = payments.map((payment) =>
    el("tr", {}, [
      el("td", { text: payment.dueDate }),
      el("td", { text: formatMoney(payment.expectedAmountCents, payment.currency) }),
      el("td", { text: formatMoney(payment.receivedAmountCents, payment.currency) }),
      el("td", { text: PAYMENT_METHOD_LABELS[payment.method] ?? payment.method }),
      el("td", {}, [el("span", { className: "badge", text: PAYMENT_STATUS_LABELS[payment.status] ?? payment.status })]),
      el("td", { text: payment.reference ?? "" }),
    ]),
  );
  const depositRows = deposits.map((deposit) =>
    el("tr", {}, [
      el("td", { text: formatMoney(deposit.amountCents, deposit.currency) }),
      el("td", {}, [el("span", { className: "badge", text: DEPOSIT_STATUS_LABELS[deposit.status] ?? deposit.status })]),
    ]),
  );

  main.append(
    tenantSection,
    spaceSection,
    terms,
    coiSection,
    el("section", { className: "panel" }, [
      el("h2", { text: "Payment ledger" }),
      table(["Due date", "Expected", "Received", "Method", "Status", "Reference"], paymentRows),
    ]),
    el("section", { className: "panel" }, [
      el("h2", { text: "Security deposits" }),
      deposits.length ? table(["Amount", "Status"], depositRows) : el("p", { text: "None" }),
    ]),
  );
}

export async function renderTenants(main) {
  main.append(el("h1", { text: "Tenants" }));
  const errorBox = el("div");
  const tenants = await api("/api/v1/tenants");
  const rows = tenants.map((tenant) =>
    clickableRow(
      [tenant.tenantType === "corporation" ? "Corporation" : "Individual", tenant.name, String(tenant.contacts.length), String(tenant.guarantors.length)],
      () => fillForm(tenant),
    ),
  );
  main.append(table(["Type", "Name", "Contacts", "Guarantors"], rows));

  const form = el("form", { className: "stack panel" });
  const idInput = el("input", { id: "tenant-id", type: "hidden" });
  const typeSelect = el("select", { id: "tenant-type" }, [option("individual", "Individual"), option("corporation", "Corporation")]);
  const nameInput = el("input", { id: "tenant-name", required: true });
  const contactName = el("input", { id: "tenant-contact-name" });
  const contactEmail = el("input", { id: "tenant-contact-email", type: "email" });
  const contactPhone = el("input", { id: "tenant-contact-phone" });
  const guarantorName = el("input", { id: "tenant-guarantor-name" });
  form.append(
    el("h2", { text: "Create or edit tenant" }),
    idInput,
    field("tenant-type", "Type", typeSelect),
    field("tenant-name", "Name", nameInput),
    field("tenant-contact-name", "Contact name", contactName),
    field("tenant-contact-email", "Contact email", contactEmail),
    field("tenant-contact-phone", "Contact phone", contactPhone),
    field("tenant-guarantor-name", "Guarantor name", guarantorName),
    errorBox,
    el("button", { type: "submit", text: "Save tenant" }),
  );

  function fillForm(tenant) {
    idInput.value = tenant.id;
    typeSelect.value = tenant.tenantType;
    nameInput.value = tenant.name;
    contactName.value = tenant.contacts[0]?.name ?? "";
    contactEmail.value = tenant.contacts[0]?.email ?? "";
    contactPhone.value = tenant.contacts[0]?.phone ?? "";
    guarantorName.value = tenant.guarantors[0]?.name ?? "";
    nameInput.focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if ((contactEmail.value || contactPhone.value) && !contactName.value) {
      showError(errorBox, { message: "Contact name is required when email or phone is entered." });
      return;
    }
    const body = {
      tenantType: typeSelect.value,
      name: nameInput.value,
      contacts: contactName.value ? [{ name: contactName.value, email: contactEmail.value || null, phone: contactPhone.value || null }] : [],
      guarantors: guarantorName.value ? [{ name: guarantorName.value }] : [],
    };
    try {
      if (idInput.value) {
        await api(`/api/v1/tenants/${idInput.value}`, { method: "PATCH", body });
      } else {
        await api("/api/v1/tenants", { method: "POST", body });
      }
      location.reload();
    } catch (error) {
      showError(errorBox, error);
    }
  });
  main.append(form);
}

export async function renderPayments(main) {
  main.append(el("h1", { text: "Payments" }));
  const errorBox = el("div");
  const [leases, tenants] = await Promise.all([api("/api/v1/leases"), api("/api/v1/tenants")]);
  const tenantsById = new Map(tenants.map((tenant) => [tenant.id, tenant]));
  const leaseFilter = el("select", { id: "payment-filter-lease" }, [option("", "All leases")]);
  for (const lease of leases) {
    leaseFilter.append(option(lease.id, leaseLabel(lease, tenantsById)));
  }
  const statusFilter = el("select", { id: "payment-filter-status" }, [
    option("", "All statuses"),
    ...Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => option(value, label)),
  ]);
  const fromFilter = el("input", { id: "payment-filter-from", type: "date" });
  const toFilter = el("input", { id: "payment-filter-to", type: "date" });
  const apply = el("button", { type: "button", text: "Apply" });
  const listBox = el("div");
  main.append(
    el("div", { className: "filter-bar panel" }, [
      field("payment-filter-lease", "Lease", leaseFilter),
      field("payment-filter-status", "Status", statusFilter),
      field("payment-filter-from", "From", fromFilter),
      field("payment-filter-to", "To", toFilter),
      apply,
    ]),
    listBox,
  );

  async function loadList() {
    while (listBox.firstChild) {
      listBox.removeChild(listBox.firstChild);
    }
    const payments = await api(
      `/api/v1/payments${query({
        leaseId: leaseFilter.value,
        status: statusFilter.value,
        from: fromFilter.value,
        to: toFilter.value,
      })}`,
    );
    const rows = payments.map((payment) =>
      clickableRow(
        [
          payment.dueDate,
          formatMoney(payment.expectedAmountCents, payment.currency),
          formatMoney(payment.receivedAmountCents, payment.currency),
          PAYMENT_METHOD_LABELS[payment.method] ?? payment.method,
          el("span", { className: "badge", text: PAYMENT_STATUS_LABELS[payment.status] ?? payment.status }),
          payment.reference ?? "",
        ],
        () => fillPayment(payment),
      ),
    );
    listBox.append(table(["Due date", "Expected", "Received", "Method", "Status", "Reference"], rows));
  }

  const form = el("form", { className: "stack panel" });
  const paymentId = el("input", { id: "payment-id", type: "hidden" });
  const leaseSelect = el("select", { id: "payment-lease" });
  for (const lease of leases) {
    leaseSelect.append(option(lease.id, leaseLabel(lease, tenantsById)));
  }
  const expected = el("input", { id: "payment-expected", inputmode: "numeric", required: true });
  const received = el("input", { id: "payment-received", inputmode: "numeric" });
  const dueDate = el("input", { id: "payment-due", type: "date", required: true });
  const receivedDate = el("input", { id: "payment-received-date", type: "date" });
  const method = el(
    "select",
    { id: "payment-method" },
    Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => option(value, label)),
  );
  const status = el(
    "select",
    { id: "payment-status" },
    Object.entries(PAYMENT_STATUS_LABELS).map(([value, label]) => option(value, label)),
  );
  const reference = el("input", { id: "payment-reference" });
  form.append(
    el("h2", { text: "Create or edit payment" }),
    paymentId,
    field("payment-lease", "Lease", leaseSelect),
    field("payment-expected", "Expected amount (cents)", expected),
    field("payment-received", "Received amount (cents)", received),
    field("payment-due", "Due date", dueDate),
    field("payment-received-date", "Received date", receivedDate),
    field("payment-method", "Method", method),
    field("payment-status", "Status", status),
    field("payment-reference", "Reference", reference),
    errorBox,
    el("button", { type: "submit", text: "Save payment" }),
  );

  function fillPayment(payment) {
    paymentId.value = payment.id;
    leaseSelect.value = payment.leaseId;
    expected.value = String(payment.expectedAmountCents);
    received.value = String(payment.receivedAmountCents);
    dueDate.value = payment.dueDate;
    receivedDate.value = payment.receivedDate ?? "";
    method.value = payment.method;
    status.value = payment.status;
    reference.value = payment.reference ?? "";
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const body = {
        leaseId: leaseSelect.value,
        expectedAmountCents: parseCentsInput(expected.value),
        receivedAmountCents: received.value === "" ? 0 : parseCentsInput(received.value),
        dueDate: dueDate.value,
        receivedDate: receivedDate.value || null,
        method: method.value,
        status: status.value,
        reference: reference.value || null,
      };
      if (paymentId.value) {
        await api(`/api/v1/payments/${paymentId.value}`, { method: "PATCH", body });
      } else {
        await api("/api/v1/payments", { method: "POST", body });
      }
      location.reload();
    } catch (error) {
      showError(errorBox, error);
    }
  });

  const depositsBox = el("div", { id: "deposit-sections" });

  async function loadDeposits() {
    while (depositsBox.firstChild) {
      depositsBox.removeChild(depositsBox.firstChild);
    }
    for (const lease of leases) {
      const deposits = await api(`/api/v1/deposits${query({ leaseId: lease.id })}`);
      const amount = el("input", { id: `deposit-amount-${lease.id}`, inputmode: "numeric", required: true });
      const status = el(
        "select",
        { id: `deposit-status-${lease.id}` },
        Object.entries(DEPOSIT_STATUS_LABELS).map(([value, label]) => option(value, label)),
      );
      const depositForm = el("form", { className: "stack" }, [
        field(`deposit-amount-${lease.id}`, "Amount (cents)", amount),
        field(`deposit-status-${lease.id}`, "Status", status),
        el("button", { type: "submit", text: "Save deposit" }),
      ]);
      depositForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        try {
          await api("/api/v1/deposits", {
            method: "POST",
            body: {
              leaseId: lease.id,
              amountCents: parseCentsInput(amount.value),
              status: status.value,
            },
          });
          await loadDeposits();
        } catch (error) {
          showError(errorBox, error);
        }
      });
      depositsBox.append(
        el("section", { className: "panel" }, [
          el("h2", { text: `Security deposits · ${leaseLabel(lease, tenantsById)}` }),
          deposits.length
            ? table(
                ["Amount", "Status"],
                deposits.map((deposit) =>
                  el("tr", {}, [
                    el("td", { text: formatMoney(deposit.amountCents, deposit.currency) }),
                    el("td", {}, [el("span", { className: "badge", text: DEPOSIT_STATUS_LABELS[deposit.status] ?? deposit.status })]),
                  ]),
                ),
              )
            : el("p", { text: "None" }),
          depositForm,
        ]),
      );
    }
  }

  apply.addEventListener("click", loadList);
  main.append(form, depositsBox);
  await loadList();
  await loadDeposits();
}

export async function renderExpenses(main) {
  main.append(el("h1", { text: "Expenses" }));
  const errorBox = el("div");
  const [entities, properties, spaces] = await Promise.all([
    api("/api/v1/entities"),
    api("/api/v1/properties"),
    api("/api/v1/spaces?includeRetired=true"),
  ]);
  const entityFilter = el("select", { id: "expense-filter-entity" }, [option("", "All entities")]);
  for (const entity of entities) {
    entityFilter.append(option(entity.id, entity.name));
  }
  const propertyFilter = el("select", { id: "expense-filter-property" }, [option("", "All properties")]);
  for (const property of properties) {
    propertyFilter.append(option(property.id, property.name));
  }
  const spaceFilter = el("select", { id: "expense-filter-space" }, [option("", "All spaces")]);
  for (const space of spaces) {
    spaceFilter.append(option(space.id, space.name));
  }
  const fromFilter = el("input", { id: "expense-filter-from", type: "date" });
  const toFilter = el("input", { id: "expense-filter-to", type: "date" });
  const apply = el("button", { type: "button", text: "Apply" });
  const listBox = el("div");
  main.append(
    el("div", { className: "filter-bar panel" }, [
      field("expense-filter-entity", "Entity", entityFilter),
      field("expense-filter-property", "Property", propertyFilter),
      field("expense-filter-space", "Space", spaceFilter),
      field("expense-filter-from", "From", fromFilter),
      field("expense-filter-to", "To", toFilter),
      apply,
    ]),
    listBox,
  );

  async function loadList() {
    while (listBox.firstChild) {
      listBox.removeChild(listBox.firstChild);
    }
    const expenses = await api(
      `/api/v1/expenses${query({
        entityId: entityFilter.value,
        propertyId: propertyFilter.value,
        spaceId: spaceFilter.value,
        from: fromFilter.value,
        to: toFilter.value,
      })}`,
    );
    const rows = expenses.map((expense) =>
      clickableRow(
        [
          expense.scopeType === "entity" ? "Entity" : expense.scopeType === "property" ? "Property" : "Space",
          expense.category === "property_tax" ? "Property tax" : expense.category[0].toUpperCase() + expense.category.slice(1),
          expense.classification === "operating" ? "Operating" : "Capital",
          expense.frequency === "one_off" ? "One-off" : "Recurring",
          formatMoney(expense.amountCents, expense.currency),
          expense.incurredDate,
          expense.vendorName ?? "",
        ],
        () => fillExpense(expense),
      ),
    );
    listBox.append(table(["Scope", "Category", "Classification", "Frequency", "Amount", "Date", "Vendor"], rows));
  }

  const form = el("form", { className: "stack panel" });
  const expenseId = el("input", { id: "expense-id", type: "hidden" });
  const scopeType = el("select", { id: "expense-scope-type" }, [
    option("entity", "Entity"),
    option("property", "Property"),
    option("space", "Space"),
  ]);
  const scopeId = el("select", { id: "expense-scope-id" });
  const category = el("select", { id: "expense-category" }, [
    option("utilities", "Utilities"),
    option("maintenance", "Maintenance"),
    option("property_tax", "Property tax"),
    option("insurance", "Insurance"),
    option("other", "Other"),
  ]);
  const classification = el("select", { id: "expense-classification" }, [option("operating", "Operating"), option("capital", "Capital")]);
  const frequency = el("select", { id: "expense-frequency" }, [option("recurring", "Recurring"), option("one_off", "One-off")]);
  const amount = el("input", { id: "expense-amount", inputmode: "numeric", required: true });
  const incurred = el("input", { id: "expense-date", type: "date", required: true });
  const vendorName = el("input", { id: "expense-vendor-name" });
  const vendorContact = el("input", { id: "expense-vendor-contact" });
  const allocSpace = el("select", { id: "expense-alloc-space" }, [option("", "No allocation")]);
  for (const space of spaces) {
    allocSpace.append(option(space.id, space.name));
  }
  const allocPct = el("input", { id: "expense-alloc-bps", inputmode: "numeric" });

  function refreshScopeOptions() {
    while (scopeId.firstChild) {
      scopeId.removeChild(scopeId.firstChild);
    }
    const source = scopeType.value === "entity" ? entities : scopeType.value === "property" ? properties : spaces;
    for (const item of source) {
      scopeId.append(option(item.id, item.name));
    }
  }
  scopeType.addEventListener("change", refreshScopeOptions);
  refreshScopeOptions();

  form.append(
    el("h2", { text: "Create or edit expense" }),
    expenseId,
    field("expense-scope-type", "Scope", scopeType),
    field("expense-scope-id", "Scope record", scopeId),
    field("expense-category", "Category", category),
    field("expense-classification", "Classification", classification),
    field("expense-frequency", "Frequency", frequency),
    field("expense-amount", "Amount (cents)", amount),
    field("expense-date", "Date", incurred),
    field("expense-vendor-name", "Vendor name", vendorName),
    field("expense-vendor-contact", "Vendor contact", vendorContact),
    field("expense-alloc-space", "Allocation space", allocSpace),
    field("expense-alloc-bps", "Allocation percentage (basis points)", allocPct),
    errorBox,
    el("button", { type: "submit", text: "Save expense" }),
  );

  function fillExpense(expense) {
    expenseId.value = expense.id;
    scopeType.value = expense.scopeType;
    refreshScopeOptions();
    scopeId.value = expense.scopeId;
    category.value = expense.category;
    classification.value = expense.classification;
    frequency.value = expense.frequency;
    amount.value = String(expense.amountCents);
    incurred.value = expense.incurredDate;
    vendorName.value = expense.vendorName ?? "";
    vendorContact.value = expense.vendorContact ?? "";
    allocSpace.value = expense.allocations[0]?.spaceId ?? "";
    allocPct.value = expense.allocations[0] ? String(expense.allocations[0].percentageBps) : "";
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const allocations = allocSpace.value
        ? [{ spaceId: allocSpace.value, percentageBps: Number(allocPct.value || "0") }]
        : [];
      const body = {
        scopeType: scopeType.value,
        scopeId: scopeId.value,
        category: category.value,
        classification: classification.value,
        frequency: frequency.value,
        amountCents: parseCentsInput(amount.value),
        incurredDate: incurred.value,
        vendorName: vendorName.value || null,
        vendorContact: vendorContact.value || null,
        allocations,
      };
      if (expenseId.value) {
        await api(`/api/v1/expenses/${expenseId.value}`, { method: "PATCH", body });
      } else {
        await api("/api/v1/expenses", { method: "POST", body });
      }
      location.reload();
    } catch (error) {
      showError(errorBox, error);
    }
  });

  apply.addEventListener("click", loadList);
  main.append(form);
  await loadList();
}

export async function renderReminders(main) {
  main.append(el("h1", { text: "Reminders" }));
  const asOf = el("input", { id: "reminder-as-of", type: "date", value: new Date().toISOString().slice(0, 10) });
  const windowDays = el("input", { id: "reminder-window", type: "number", min: "0", value: "30" });
  const apply = el("button", { type: "button", text: "Apply" });
  const listBox = el("div");
  main.append(
    el("div", { className: "filter-bar panel" }, [
      field("reminder-as-of", "As of", asOf),
      field("reminder-window", "Window (days)", windowDays),
      apply,
    ]),
    listBox,
  );

  async function load() {
    while (listBox.firstChild) {
      listBox.removeChild(listBox.firstChild);
    }
    try {
      const reminders = await api(`/api/v1/reminders${query({ asOf: asOf.value, windowDays: windowDays.value || "30" })}`);
      if (!reminders.length) {
        listBox.append(el("p", { className: "muted", text: "No reminders in this window." }));
        return;
      }
      const groups = new Map();
      for (const reminder of reminders) {
        const label = REMINDER_LABELS[reminder.type] ?? reminder.type;
        const list = groups.get(label) ?? [];
        list.push(reminder);
        groups.set(label, list);
      }
      for (const [label, items] of groups) {
        const section = el("section", { className: "panel" }, [el("h2", { text: label })]);
        const ul = el("ul");
        for (const reminder of items) {
          const li = el("li");
          const text = `${reminder.date}: ${reminder.message}`;
          if (reminder.leaseId) {
            li.append(el("a", { href: `#/agreements/${reminder.leaseId}`, text }));
          } else {
            li.append(document.createTextNode(text));
          }
          ul.append(li);
        }
        section.append(ul);
        listBox.append(section);
      }
    } catch (error) {
      showError(listBox, error);
    }
  }

  apply.addEventListener("click", load);
  await load();
}
