import { migrate } from "./db/migrate.js";
import { openDatabase, resolveDbPath } from "./db/database.js";
import { Services } from "./services.js";

function seed(): void {
  const db = openDatabase(resolveDbPath());
  migrate(db);
  const services = new Services(db);
  if (services.listEntities().length > 0) {
    db.close();
    return;
  }

  const entity = services.createEntity({ name: "North Holdings" });
  const residential = services.createProperty({
    entityId: entity.id,
    name: "Maple Court",
    propertyType: "residential",
  });
  const commercial = services.createProperty({
    entityId: entity.id,
    name: "Harbor Warehouse",
    propertyType: "commercial",
  });
  const parkingLot = services.createProperty({
    entityId: entity.id,
    name: "Lot A",
    propertyType: "parking",
  });
  const farmland = services.createProperty({
    entityId: entity.id,
    name: "River Field",
    propertyType: "farmland",
  });
  const industrial = services.createProperty({
    entityId: entity.id,
    name: "East Plant",
    propertyType: "industrial",
  });

  const unitA = services.createSpace({
    propertyId: residential.id,
    name: "Unit A",
    description: "Two-bedroom apartment",
    spaceType: "residential",
    effectiveFrom: "2024-01-01",
    isExclusive: true,
  });
  const warehouse = services.createSpace({
    propertyId: commercial.id,
    name: "Main floor",
    description: "Open warehouse floor",
    spaceType: "commercial",
    effectiveFrom: "2024-01-01",
    isExclusive: true,
  });
  const split = services.splitSpace(warehouse.id, {
    effectiveDate: "2025-06-01",
    children: [
      { name: "South half", description: "South warehouse bay" },
      { name: "North half", description: "North warehouse bay" },
    ],
  });
  const south = split.children[0];
  const parking = services.createSpace({
    propertyId: parkingLot.id,
    name: "Spot 12",
    description: "Covered parking spot",
    spaceType: "parking",
    effectiveFrom: "2024-01-01",
    isExclusive: true,
  });
  services.createSpace({
    propertyId: farmland.id,
    name: "North acreage",
    description: "Tillable farmland",
    spaceType: "farmland",
    effectiveFrom: "2024-01-01",
    isExclusive: false,
  });
  services.createSpace({
    propertyId: industrial.id,
    name: "Bay 1",
    description: "Industrial bay",
    spaceType: "industrial",
    effectiveFrom: "2024-01-01",
    isExclusive: true,
  });

  const tenant = services.createTenant({
    tenantType: "individual",
    name: "Alex Tenant",
    contacts: [{ name: "Alex Tenant", email: "alex.tenant@example.com", phone: "555-0101", role: "primary" }],
    guarantors: [{ name: "Sam Guarantor", email: "sam.guarantor@example.com", phone: "555-0102" }],
  });
  const corp = services.createTenant({
    tenantType: "corporation",
    name: "Example Logistics Inc",
    contacts: [{ name: "Riley Contact", email: "riley.contact@example.com", phone: "555-0103", role: "manager" }],
    guarantors: [],
  });

  const apartmentLease = services.createLease({
    tenantId: tenant.id,
    spaceIds: [unitA.id],
    leaseType: "fixed",
    status: "active",
    monthlyRentCents: 125000,
    currency: "CAD",
    startDate: "2025-01-01",
    endDate: "2026-12-31",
    renewalNoticeDays: 60,
    terminationNoticeDays: 30,
    camNnnPassThrough: false,
    escalations: [{ effectiveDate: "2026-01-01", monthlyRentCents: 130000 }],
    cois: [{ insurer: "Example Mutual", policyRef: "POL-100", expiryDate: "2026-11-15" }],
  });
  const warehouseLease = services.createLease({
    tenantId: corp.id,
    spaceIds: [south.id, parking.id],
    leaseType: "month_to_month",
    status: "active",
    monthlyRentCents: 450000,
    currency: "CAD",
    startDate: "2025-06-01",
    endDate: null,
    renewalNoticeDays: null,
    terminationNoticeDays: 30,
    camNnnPassThrough: true,
    escalations: [],
    cois: [{ insurer: "Example Mutual", policyRef: "POL-200", expiryDate: "2027-01-31" }],
  });

  services.createPayment({
    leaseId: apartmentLease.id,
    expectedAmountCents: 125000,
    receivedAmountCents: 125000,
    currency: "CAD",
    dueDate: "2026-01-01",
    receivedDate: "2026-01-02",
    method: "etransfer",
    status: "paid",
    reference: "ET-1001",
  });
  services.createPayment({
    leaseId: apartmentLease.id,
    expectedAmountCents: 125000,
    receivedAmountCents: 50000,
    currency: "CAD",
    dueDate: "2026-02-01",
    receivedDate: "2026-02-03",
    method: "cheque",
    status: "partial",
    reference: "CHQ-1002",
  });
  services.createPayment({
    leaseId: warehouseLease.id,
    expectedAmountCents: 450000,
    receivedAmountCents: 0,
    currency: "CAD",
    dueDate: "2026-02-01",
    receivedDate: null,
    method: "cheque",
    status: "nsf",
    reference: "CHQ-2001",
  });
  services.createDeposit({
    leaseId: apartmentLease.id,
    amountCents: 125000,
    currency: "CAD",
    receivedDate: "2025-01-01",
    status: "held",
  });
  services.createExpense({
    scopeType: "property",
    scopeId: residential.id,
    category: "utilities",
    classification: "operating",
    frequency: "recurring",
    amountCents: 18000,
    currency: "CAD",
    incurredDate: "2026-01-20",
    vendorName: "Example Power",
    vendorContact: "billing@example.com",
    allocations: [{ spaceId: unitA.id, percentageBps: 10000 }],
  });
  services.createExpense({
    scopeType: "space",
    scopeId: south.id,
    category: "maintenance",
    classification: "capital",
    frequency: "one_off",
    amountCents: 250000,
    currency: "CAD",
    incurredDate: "2026-02-10",
    vendorName: "Example Roofing",
    vendorContact: "service@example.com",
    allocations: [],
  });

  db.close();
}

seed();
