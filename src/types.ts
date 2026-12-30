import type {
  DepositStatus,
  ExpenseCategory,
  ExpenseClass,
  ExpenseFrequency,
  ExpenseScope,
  LeaseStatus,
  LeaseType,
  PaymentMethod,
  PaymentStatus,
  PropertyType,
  SpaceStatus,
  TenantType,
} from "./domain/validate.js";

export interface Entity {
  id: string;
  name: string;
}

export interface Property {
  id: string;
  entityId: string;
  name: string;
  propertyType: PropertyType;
  latitude: number | null;
  longitude: number | null;
  geometryGeoJson: unknown | null;
  areaSqMeters: number | null;
  areaSqFt: number | null;
  areaAcres: number | null;
}

export interface Space {
  id: string;
  propertyId: string;
  parentSpaceId: string | null;
  name: string;
  description: string;
  spaceType: PropertyType;
  status: SpaceStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  isExclusive: boolean;
  geometryGeoJson: unknown | null;
  blueprintOverlayJson: unknown | null;
  areaSqMeters: number | null;
  areaSqFt: number | null;
  areaAcres: number | null;
}

export interface TenantContact {
  name: string;
  email?: string | null;
  phone?: string | null;
  role?: string | null;
}

export interface TenantGuarantor {
  name: string;
  email?: string | null;
  phone?: string | null;
}

export interface Tenant {
  id: string;
  tenantType: TenantType;
  name: string;
  contacts: TenantContact[];
  guarantors: TenantGuarantor[];
}

export interface LeaseEscalation {
  effectiveDate: string;
  monthlyRentCents: number;
}

export interface LeaseCoi {
  insurer: string;
  policyRef?: string | null;
  expiryDate: string;
}

export interface Lease {
  id: string;
  tenantId: string;
  spaceIds: string[];
  leaseType: LeaseType;
  status: LeaseStatus;
  monthlyRentCents: number;
  currency: string;
  startDate: string;
  endDate: string | null;
  renewalNoticeDays: number | null;
  terminationNoticeDays: number | null;
  camNnnPassThrough: boolean;
  escalations: LeaseEscalation[];
  cois: LeaseCoi[];
}

export interface Payment {
  id: string;
  leaseId: string;
  expectedAmountCents: number;
  receivedAmountCents: number;
  currency: string;
  dueDate: string;
  receivedDate: string | null;
  method: PaymentMethod;
  status: PaymentStatus;
  reference: string | null;
}

export interface Deposit {
  id: string;
  leaseId: string;
  amountCents: number;
  currency: string;
  receivedDate: string | null;
  status: DepositStatus;
}

export interface ExpenseAllocation {
  spaceId: string;
  percentageBps: number;
}

export interface Expense {
  id: string;
  scopeType: ExpenseScope;
  scopeId: string;
  category: ExpenseCategory;
  classification: ExpenseClass;
  frequency: ExpenseFrequency;
  amountCents: number;
  currency: string;
  incurredDate: string;
  vendorName: string | null;
  vendorContact: string | null;
  allocations: ExpenseAllocation[];
}

export interface Reminder {
  type: "lease_expiration" | "renewal_notice" | "termination_notice" | "overdue_rent" | "coi_expiry";
  date: string;
  leaseId: string | null;
  spaceIds: string[];
  tenantId: string | null;
  message: string;
}

export interface Dashboard {
  expectedRentCents: number;
  receivedRentCents: number;
  totalExpensesCents: number;
  operatingExpensesCents: number;
  capitalExpensesCents: number;
  noiCents: number;
  netCashFlowCents: number;
  totalSpaces: number;
  occupiedSpaces: number;
  occupancyRateBps: number;
  vacancyRateBps: number;
  currency: string;
  upcomingReminders: Reminder[];
}

export interface HierarchyLease {
  id: string;
  tenantId: string;
  tenantName: string;
  status: LeaseStatus;
  startDate: string;
  endDate: string | null;
}

export interface HierarchySpace {
  id: string;
  propertyId: string;
  parentSpaceId: string | null;
  name: string;
  description: string;
  spaceType: PropertyType;
  status: SpaceStatus;
  effectiveFrom: string;
  effectiveTo: string | null;
  isExclusive: boolean;
  leases: HierarchyLease[];
  children: HierarchySpace[];
}

export interface HierarchyProperty {
  id: string;
  entityId: string;
  name: string;
  propertyType: PropertyType;
  spaces: HierarchySpace[];
}

export interface HierarchyEntity {
  id: string;
  name: string;
  properties: HierarchyProperty[];
}

export interface Hierarchy {
  entities: HierarchyEntity[];
}

export interface DocumentLink {
  id: string;
  documentId: string;
  targetType: "entity" | "property" | "space" | "lease" | "payment" | "expense";
  targetId: string;
  createdAt: string;
}

export interface StoredDocument {
  id: string;
  title: string | null;
  originalFilename: string;
  mimeType: string;
  sizeBytes: number;
  storageKey: string;
  category: "cheque" | "lease" | "receipt" | "invoice" | "coi" | "other";
  notes: string | null;
  createdAt: string;
}

export interface DocumentRecord extends Omit<StoredDocument, "storageKey"> {
  attachments: DocumentLink[];
}

export interface ReviewQueueItem {
  id: string;
  documentId: string;
  providerName: string;
  status: "pending" | "confirmed" | "rejected";
  suggestedAction: "post_payment" | "create_expense" | "update_lease_coi";
  rawText: string | null;
  extractedFields: Record<string, unknown>;
  reviewedFields: Record<string, unknown> | null;
  confidence: number | null;
  appliedRecordType: "payment" | "expense" | "lease" | null;
  appliedRecordId: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface ReviewQueueListItem extends ReviewQueueItem {
  document: {
    id: string;
    title: string | null;
    originalFilename: string;
    mimeType: string;
    category: StoredDocument["category"];
  };
}
