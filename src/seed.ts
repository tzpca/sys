import { migrate } from "./db/migrate.js";
import { openDatabase, resolveDbPath } from "./db/database.js";
import { Services } from "./services.js";

async function seed(): Promise<void> {
  const db = openDatabase(resolveDbPath());
  migrate(db);
  const services = new Services(db);
  try {
    if (services.listEntities().length === 0) {
      seedRegistry(services);
    }
    await seedDocuments(services);
  } finally {
    db.close();
  }
}

function seedRegistry(services: Services): void {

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
  const north = split.children[1];
  const parking = services.createSpace({
    propertyId: parkingLot.id,
    name: "Spot 12",
    description: "Covered parking spot",
    spaceType: "parking",
    effectiveFrom: "2024-01-01",
    isExclusive: true,
  });
  const parkingBay = services.createSpace({
    propertyId: parkingLot.id,
    name: "Spot 13",
    description: "Open parking bay",
    spaceType: "parking",
    effectiveFrom: "2024-01-01",
    isExclusive: true,
  });
  const acreage = services.createSpace({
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

  services.putPropertyGeometry(commercial.id, {
    latitude: 12.3405,
    longitude: 56.7805,
    geometryGeoJson: rect(56.78, 12.34, 56.781, 12.341),
  });
  services.putPropertyGeometry(farmland.id, {
    latitude: 12.342,
    longitude: 56.783,
    geometryGeoJson: rect(56.782, 12.341, 56.784, 12.343),
  });
  services.putPropertyGeometry(parkingLot.id, {
    latitude: 12.3395,
    longitude: 56.7804,
    geometryGeoJson: rect(56.78, 12.339, 56.7808, 12.34),
  });
  services.putSpaceGeometry(warehouse.id, { geometryGeoJson: rect(56.78, 12.34, 56.781, 12.341) });
  services.putSpaceGeometry(south.id, { geometryGeoJson: rect(56.78, 12.34, 56.781, 12.3405) });
  services.putSpaceGeometry(north.id, { geometryGeoJson: rect(56.78, 12.3405, 56.781, 12.341) });
  services.putSpaceGeometry(parking.id, { geometryGeoJson: rect(56.78005, 12.3391, 56.78035, 12.33945) });
  services.putSpaceGeometry(parkingBay.id, { geometryGeoJson: rect(56.7804, 12.3391, 56.7807, 12.33945) });
  services.putSpaceGeometry(acreage.id, { geometryGeoJson: rect(56.7821, 12.3411, 56.7839, 12.3429) });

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
  const grower = services.createTenant({
    tenantType: "individual",
    name: "Casey Grower",
    contacts: [{ name: "Casey Grower", email: "casey.grower@example.com", phone: "555-0104", role: "primary" }],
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
  services.createLease({
    tenantId: grower.id,
    spaceIds: [acreage.id],
    leaseType: "fixed",
    status: "active",
    monthlyRentCents: 80000,
    currency: "CAD",
    startDate: "2025-03-01",
    endDate: "2026-10-31",
    renewalNoticeDays: 30,
    terminationNoticeDays: 30,
    camNnnPassThrough: false,
    escalations: [],
    cois: [],
  });
  services.createLease({
    tenantId: corp.id,
    spaceIds: [acreage.id],
    leaseType: "month_to_month",
    status: "active",
    monthlyRentCents: 60000,
    currency: "CAD",
    startDate: "2025-04-01",
    endDate: null,
    renewalNoticeDays: null,
    terminationNoticeDays: 30,
    camNnnPassThrough: false,
    escalations: [],
    cois: [],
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
}

async function seedDocuments(services: Services): Promise<void> {
  if (services.repo.countDocuments() > 0) {
    return;
  }
  const chequeText = [
    "Payer: Example Logistics Inc",
    "Date: 2026-02-03",
    "Amount: 1250.00",
    "Cheque No: CHQ-3001",
    "Memo: February rent",
  ].join("\n");
  const receiptText = [
    "Vendor: Example Power",
    "Date: 2026-02-12",
    "Total: 180.00",
    "Tax: 23.40",
    "Category: utilities",
  ].join("\n");
  await services.createDocument({
    fileName: "sample-cheque.txt",
    mimeType: "text/plain",
    contentBase64: Buffer.from(chequeText, "utf8").toString("base64"),
    category: "cheque",
    title: "Sample cheque",
    notes: "Synthetic seed cheque for the review queue",
    autoScan: true,
  });
  await services.createDocument({
    fileName: "sample-receipt.txt",
    mimeType: "text/plain",
    contentBase64: Buffer.from(receiptText, "utf8").toString("base64"),
    category: "receipt",
    title: "Sample receipt",
    notes: "Synthetic seed receipt for the review queue",
    autoScan: true,
  });
}

function rect(west: number, south: number, east: number, north: number) {
  return {
    type: "Polygon",
    coordinates: [
      [
        [west, south],
        [east, south],
        [east, north],
        [west, north],
        [west, south],
      ],
    ],
  };
}

seed().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed to seed");
  process.exit(1);
});
