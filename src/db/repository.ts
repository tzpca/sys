import type { DatabaseSync } from "node:sqlite";
import { asBool, asInt, parseJsonColumn, stringifyJsonColumn } from "./database.js";
import type {
  Deposit,
  DocumentLink,
  Entity,
  Expense,
  ExpenseAllocation,
  Lease,
  LeaseCoi,
  LeaseEscalation,
  Payment,
  Property,
  ReviewQueueItem,
  Space,
  StoredDocument,
  Tenant,
  TenantContact,
  TenantGuarantor,
} from "../types.js";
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
} from "../domain/validate.js";

type Row = Record<string, unknown>;

function str(row: Row, key: string): string {
  return String(row[key]);
}

function strOrNull(row: Row, key: string): string | null {
  const value = row[key];
  return value === null || value === undefined ? null : String(value);
}

function numOrNull(row: Row, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export class Repository {
  constructor(private readonly db: DatabaseSync) {}

  listEntities(): Entity[] {
    return this.db.prepare("SELECT id, name FROM entities ORDER BY name, id").all().map((row) => this.mapEntity(row as Row));
  }

  getEntity(id: string): Entity | null {
    const row = this.db.prepare("SELECT id, name FROM entities WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapEntity(row) : null;
  }

  insertEntity(entity: Entity): void {
    this.db.prepare("INSERT INTO entities (id, name) VALUES (?, ?)").run(entity.id, entity.name);
  }

  updateEntity(entity: Entity): void {
    this.db.prepare("UPDATE entities SET name = ? WHERE id = ?").run(entity.name, entity.id);
  }

  listProperties(entityId?: string): Property[] {
    const rows = entityId
      ? this.db.prepare("SELECT * FROM properties WHERE entity_id = ? ORDER BY name, id").all(entityId)
      : this.db.prepare("SELECT * FROM properties ORDER BY name, id").all();
    return rows.map((row) => this.mapProperty(row as Row));
  }

  getProperty(id: string): Property | null {
    const row = this.db.prepare("SELECT * FROM properties WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapProperty(row) : null;
  }

  insertProperty(property: Property): void {
    this.db
      .prepare(
        `INSERT INTO properties (
          id, entity_id, name, property_type, latitude, longitude, geometry_geojson, area_sq_meters
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        property.id,
        property.entityId,
        property.name,
        property.propertyType,
        property.latitude,
        property.longitude,
        stringifyJsonColumn(property.geometryGeoJson),
        property.areaSqMeters,
      );
  }

  updateProperty(property: Property): void {
    this.db
      .prepare(
        `UPDATE properties SET
          entity_id = ?, name = ?, property_type = ?, latitude = ?, longitude = ?,
          geometry_geojson = ?, area_sq_meters = ?
        WHERE id = ?`,
      )
      .run(
        property.entityId,
        property.name,
        property.propertyType,
        property.latitude,
        property.longitude,
        stringifyJsonColumn(property.geometryGeoJson),
        property.areaSqMeters,
        property.id,
      );
  }

  listSpaces(propertyId: string | undefined, includeRetired: boolean): Space[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (propertyId) {
      clauses.push("property_id = ?");
      params.push(propertyId);
    }
    if (!includeRetired) {
      clauses.push("status = 'active'");
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .prepare(`SELECT * FROM spaces ${where} ORDER BY name, id`)
      .all(...params)
      .map((row) => this.mapSpace(row as Row));
  }

  getSpace(id: string): Space | null {
    const row = this.db.prepare("SELECT * FROM spaces WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapSpace(row) : null;
  }

  insertSpace(space: Space): void {
    this.db
      .prepare(
        `INSERT INTO spaces (
          id, property_id, parent_space_id, name, description, space_type, status,
          effective_from, effective_to, is_exclusive, geometry_geojson, blueprint_overlay_json,
          area_sq_meters
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        space.id,
        space.propertyId,
        space.parentSpaceId,
        space.name,
        space.description,
        space.spaceType,
        space.status,
        space.effectiveFrom,
        space.effectiveTo,
        space.isExclusive ? 1 : 0,
        stringifyJsonColumn(space.geometryGeoJson),
        stringifyJsonColumn(space.blueprintOverlayJson),
        space.areaSqMeters,
      );
  }

  updateSpace(space: Space): void {
    this.db
      .prepare(
        `UPDATE spaces SET
          property_id = ?, parent_space_id = ?, name = ?, description = ?, space_type = ?, status = ?,
          effective_from = ?, effective_to = ?, is_exclusive = ?, geometry_geojson = ?, blueprint_overlay_json = ?,
          area_sq_meters = ?
        WHERE id = ?`,
      )
      .run(
        space.propertyId,
        space.parentSpaceId,
        space.name,
        space.description,
        space.spaceType,
        space.status,
        space.effectiveFrom,
        space.effectiveTo,
        space.isExclusive ? 1 : 0,
        stringifyJsonColumn(space.geometryGeoJson),
        stringifyJsonColumn(space.blueprintOverlayJson),
        space.areaSqMeters,
        space.id,
      );
  }

  listTenants(): Tenant[] {
    return this.db
      .prepare("SELECT * FROM tenants ORDER BY name, id")
      .all()
      .map((row) => this.hydrateTenant(row as Row));
  }

  getTenant(id: string): Tenant | null {
    const row = this.db.prepare("SELECT * FROM tenants WHERE id = ?").get(id) as Row | undefined;
    return row ? this.hydrateTenant(row) : null;
  }

  insertTenant(tenant: Tenant): void {
    this.db.prepare("INSERT INTO tenants (id, tenant_type, name) VALUES (?, ?, ?)").run(tenant.id, tenant.tenantType, tenant.name);
    this.replaceTenantPeople(tenant);
  }

  updateTenant(tenant: Tenant): void {
    this.db.prepare("UPDATE tenants SET tenant_type = ?, name = ? WHERE id = ?").run(tenant.tenantType, tenant.name, tenant.id);
    this.replaceTenantPeople(tenant);
  }

  listLeases(filters: { spaceId?: string; tenantId?: string; status?: string }): Lease[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters.tenantId) {
      clauses.push("l.tenant_id = ?");
      params.push(filters.tenantId);
    }
    if (filters.status) {
      clauses.push("l.status = ?");
      params.push(filters.status);
    }
    if (filters.spaceId) {
      clauses.push("EXISTS (SELECT 1 FROM lease_spaces ls WHERE ls.lease_id = l.id AND ls.space_id = ?)");
      params.push(filters.spaceId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .prepare(`SELECT l.* FROM leases l ${where} ORDER BY l.start_date, l.id`)
      .all(...params)
      .map((row) => this.hydrateLease(row as Row));
  }

  getLease(id: string): Lease | null {
    const row = this.db.prepare("SELECT * FROM leases WHERE id = ?").get(id) as Row | undefined;
    return row ? this.hydrateLease(row) : null;
  }

  insertLease(lease: Lease): void {
    this.db
      .prepare(
        `INSERT INTO leases (
          id, tenant_id, lease_type, status, monthly_rent_cents, currency, start_date, end_date,
          renewal_notice_days, termination_notice_days, cam_nnn_pass_through
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        lease.id,
        lease.tenantId,
        lease.leaseType,
        lease.status,
        lease.monthlyRentCents,
        lease.currency,
        lease.startDate,
        lease.endDate,
        lease.renewalNoticeDays,
        lease.terminationNoticeDays,
        lease.camNnnPassThrough ? 1 : 0,
      );
    this.replaceLeaseChildren(lease);
  }

  updateLease(lease: Lease): void {
    this.db
      .prepare(
        `UPDATE leases SET
          tenant_id = ?, lease_type = ?, status = ?, monthly_rent_cents = ?, currency = ?, start_date = ?,
          end_date = ?, renewal_notice_days = ?, termination_notice_days = ?, cam_nnn_pass_through = ?
        WHERE id = ?`,
      )
      .run(
        lease.tenantId,
        lease.leaseType,
        lease.status,
        lease.monthlyRentCents,
        lease.currency,
        lease.startDate,
        lease.endDate,
        lease.renewalNoticeDays,
        lease.terminationNoticeDays,
        lease.camNnnPassThrough ? 1 : 0,
        lease.id,
      );
    this.replaceLeaseChildren(lease);
  }

  listPayments(filters: { leaseId?: string; status?: string; from?: string; to?: string }): Payment[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filters.leaseId) {
      clauses.push("lease_id = ?");
      params.push(filters.leaseId);
    }
    if (filters.status) {
      clauses.push("status = ?");
      params.push(filters.status);
    }
    if (filters.from) {
      clauses.push("due_date >= ?");
      params.push(filters.from);
    }
    if (filters.to) {
      clauses.push("due_date <= ?");
      params.push(filters.to);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .prepare(`SELECT * FROM payments ${where} ORDER BY due_date, id`)
      .all(...params)
      .map((row) => this.mapPayment(row as Row));
  }

  getPayment(id: string): Payment | null {
    const row = this.db.prepare("SELECT * FROM payments WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapPayment(row) : null;
  }

  insertPayment(payment: Payment): void {
    this.db
      .prepare(
        `INSERT INTO payments (
          id, lease_id, expected_amount_cents, received_amount_cents, currency, due_date, received_date, method, status, reference
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        payment.id,
        payment.leaseId,
        payment.expectedAmountCents,
        payment.receivedAmountCents,
        payment.currency,
        payment.dueDate,
        payment.receivedDate,
        payment.method,
        payment.status,
        payment.reference,
      );
  }

  updatePayment(payment: Payment): void {
    this.db
      .prepare(
        `UPDATE payments SET
          lease_id = ?, expected_amount_cents = ?, received_amount_cents = ?, currency = ?, due_date = ?,
          received_date = ?, method = ?, status = ?, reference = ?
        WHERE id = ?`,
      )
      .run(
        payment.leaseId,
        payment.expectedAmountCents,
        payment.receivedAmountCents,
        payment.currency,
        payment.dueDate,
        payment.receivedDate,
        payment.method,
        payment.status,
        payment.reference,
        payment.id,
      );
  }

  listDeposits(leaseId?: string): Deposit[] {
    const rows = leaseId
      ? this.db.prepare("SELECT * FROM deposits WHERE lease_id = ? ORDER BY id").all(leaseId)
      : this.db.prepare("SELECT * FROM deposits ORDER BY id").all();
    return rows.map((row) => this.mapDeposit(row as Row));
  }

  getDeposit(id: string): Deposit | null {
    const row = this.db.prepare("SELECT * FROM deposits WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapDeposit(row) : null;
  }

  insertDeposit(deposit: Deposit): void {
    this.db
      .prepare("INSERT INTO deposits (id, lease_id, amount_cents, currency, received_date, status) VALUES (?, ?, ?, ?, ?, ?)")
      .run(deposit.id, deposit.leaseId, deposit.amountCents, deposit.currency, deposit.receivedDate, deposit.status);
  }

  updateDeposit(deposit: Deposit): void {
    this.db
      .prepare("UPDATE deposits SET lease_id = ?, amount_cents = ?, currency = ?, received_date = ?, status = ? WHERE id = ?")
      .run(deposit.leaseId, deposit.amountCents, deposit.currency, deposit.receivedDate, deposit.status, deposit.id);
  }

  listExpenses(filters: { entityId?: string; propertyId?: string; spaceId?: string; from?: string; to?: string }): Expense[] {
    const expenses = this.db
      .prepare("SELECT * FROM expenses ORDER BY incurred_date, id")
      .all()
      .map((row) => this.hydrateExpense(row as Row));
    return expenses.filter((expense) => {
      if (filters.from && expense.incurredDate < filters.from) {
        return false;
      }
      if (filters.to && expense.incurredDate > filters.to) {
        return false;
      }
      if (filters.spaceId) {
        const scoped = expense.scopeType === "space" && expense.scopeId === filters.spaceId;
        const allocated = expense.allocations.some((row) => row.spaceId === filters.spaceId);
        if (!scoped && !allocated) {
          return false;
        }
      }
      if (filters.propertyId && !this.expenseTouchesProperty(expense, filters.propertyId)) {
        return false;
      }
      if (filters.entityId && !this.expenseTouchesEntity(expense, filters.entityId)) {
        return false;
      }
      return true;
    });
  }

  getExpense(id: string): Expense | null {
    const row = this.db.prepare("SELECT * FROM expenses WHERE id = ?").get(id) as Row | undefined;
    return row ? this.hydrateExpense(row) : null;
  }

  insertExpense(expense: Expense): void {
    this.db
      .prepare(
        `INSERT INTO expenses (
          id, scope_type, scope_id, category, classification, frequency, amount_cents, currency,
          incurred_date, vendor_name, vendor_contact
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        expense.id,
        expense.scopeType,
        expense.scopeId,
        expense.category,
        expense.classification,
        expense.frequency,
        expense.amountCents,
        expense.currency,
        expense.incurredDate,
        expense.vendorName,
        expense.vendorContact,
      );
    this.replaceAllocations(expense);
  }

  updateExpense(expense: Expense): void {
    this.db
      .prepare(
        `UPDATE expenses SET
          scope_type = ?, scope_id = ?, category = ?, classification = ?, frequency = ?, amount_cents = ?,
          currency = ?, incurred_date = ?, vendor_name = ?, vendor_contact = ?
        WHERE id = ?`,
      )
      .run(
        expense.scopeType,
        expense.scopeId,
        expense.category,
        expense.classification,
        expense.frequency,
        expense.amountCents,
        expense.currency,
        expense.incurredDate,
        expense.vendorName,
        expense.vendorContact,
        expense.id,
      );
    this.replaceAllocations(expense);
  }

  allPayments(): Payment[] {
    return this.listPayments({});
  }

  allExpenses(): Expense[] {
    return this.listExpenses({});
  }

  allLeases(): Lease[] {
    return this.listLeases({});
  }

  allSpaces(): Space[] {
    return this.listSpaces(undefined, true);
  }

  countDocuments(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS count FROM documents").get() as Row;
    return asInt(row.count);
  }

  listDocuments(): StoredDocument[] {
    return this.db
      .prepare("SELECT * FROM documents ORDER BY created_at DESC, id")
      .all()
      .map((row) => this.mapDocument(row as Row));
  }

  getDocument(id: string): StoredDocument | null {
    const row = this.db.prepare("SELECT * FROM documents WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapDocument(row) : null;
  }

  insertDocument(document: StoredDocument): void {
    this.db
      .prepare(
        `INSERT INTO documents (
          id, title, original_filename, mime_type, size_bytes, storage_key, category, notes, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        document.id,
        document.title,
        document.originalFilename,
        document.mimeType,
        document.sizeBytes,
        document.storageKey,
        document.category,
        document.notes,
        document.createdAt,
      );
  }

  listDocumentLinks(documentId: string): DocumentLink[] {
    return this.db
      .prepare("SELECT * FROM document_links WHERE document_id = ? ORDER BY created_at, id")
      .all(documentId)
      .map((row) => this.mapDocumentLink(row as Row));
  }

  listDocumentLinksForTarget(targetType: string, targetId: string): DocumentLink[] {
    return this.db
      .prepare("SELECT * FROM document_links WHERE target_type = ? AND target_id = ? ORDER BY created_at, id")
      .all(targetType, targetId)
      .map((row) => this.mapDocumentLink(row as Row));
  }

  getDocumentLink(id: string): DocumentLink | null {
    const row = this.db.prepare("SELECT * FROM document_links WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapDocumentLink(row) : null;
  }

  findDocumentLink(documentId: string, targetType: string, targetId: string): DocumentLink | null {
    const row = this.db
      .prepare("SELECT * FROM document_links WHERE document_id = ? AND target_type = ? AND target_id = ?")
      .get(documentId, targetType, targetId) as Row | undefined;
    return row ? this.mapDocumentLink(row) : null;
  }

  insertDocumentLink(link: DocumentLink): void {
    this.db
      .prepare(
        `INSERT INTO document_links (id, document_id, target_type, target_id, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(link.id, link.documentId, link.targetType, link.targetId, link.createdAt);
  }

  deleteDocumentLink(id: string): void {
    this.db.prepare("DELETE FROM document_links WHERE id = ?").run(id);
  }

  listReviewItems(status?: string): ReviewQueueItem[] {
    const rows = status
      ? this.db.prepare("SELECT * FROM review_queue_items WHERE status = ? ORDER BY created_at DESC, id").all(status)
      : this.db.prepare("SELECT * FROM review_queue_items ORDER BY created_at DESC, id").all();
    return rows.map((row) => this.mapReviewItem(row as Row));
  }

  listReviewItemsForDocument(documentId: string): ReviewQueueItem[] {
    return this.db
      .prepare("SELECT * FROM review_queue_items WHERE document_id = ? ORDER BY created_at DESC, id")
      .all(documentId)
      .map((row) => this.mapReviewItem(row as Row));
  }

  getReviewItem(id: string): ReviewQueueItem | null {
    const row = this.db.prepare("SELECT * FROM review_queue_items WHERE id = ?").get(id) as Row | undefined;
    return row ? this.mapReviewItem(row) : null;
  }

  insertReviewItem(item: ReviewQueueItem): void {
    this.db
      .prepare(
        `INSERT INTO review_queue_items (
          id, document_id, provider_name, status, suggested_action, raw_text, extracted_fields_json,
          reviewed_fields_json, confidence, applied_record_type, applied_record_id, created_at, reviewed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        item.id,
        item.documentId,
        item.providerName,
        item.status,
        item.suggestedAction,
        item.rawText,
        stringifyJsonColumn(item.extractedFields) ?? "{}",
        stringifyJsonColumn(item.reviewedFields),
        item.confidence,
        item.appliedRecordType,
        item.appliedRecordId,
        item.createdAt,
        item.reviewedAt,
      );
  }

  confirmReviewItem(
    id: string,
    reviewedFields: Record<string, unknown>,
    appliedRecordType: "payment" | "expense" | "lease",
    appliedRecordId: string,
    reviewedAt: string,
  ): boolean {
    const result = this.db
      .prepare(
        `UPDATE review_queue_items SET
          status = 'confirmed',
          reviewed_fields_json = ?,
          applied_record_type = ?,
          applied_record_id = ?,
          reviewed_at = ?
        WHERE id = ? AND status = 'pending'`,
      )
      .run(stringifyJsonColumn(reviewedFields), appliedRecordType, appliedRecordId, reviewedAt, id);
    return Number(result.changes) === 1;
  }

  rejectReviewItem(id: string, reviewedAt: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE review_queue_items SET status = 'rejected', reviewed_at = ?
         WHERE id = ? AND status = 'pending'`,
      )
      .run(reviewedAt, id);
    return Number(result.changes) === 1;
  }

  getLeaseCoi(id: string): (LeaseCoi & { id: string; leaseId: string }) | null {
    const row = this.db.prepare("SELECT id, lease_id, insurer, policy_ref, expiry_date FROM lease_cois WHERE id = ?").get(id) as
      | Row
      | undefined;
    if (!row) {
      return null;
    }
    return {
      id: str(row, "id"),
      leaseId: str(row, "lease_id"),
      insurer: str(row, "insurer"),
      policyRef: strOrNull(row, "policy_ref"),
      expiryDate: str(row, "expiry_date"),
    };
  }

  insertLeaseCoi(id: string, leaseId: string, coi: LeaseCoi): void {
    this.db
      .prepare("INSERT INTO lease_cois (id, lease_id, insurer, policy_ref, expiry_date) VALUES (?, ?, ?, ?, ?)")
      .run(id, leaseId, coi.insurer, coi.policyRef ?? null, coi.expiryDate);
  }

  updateLeaseCoi(id: string, coi: LeaseCoi): void {
    this.db
      .prepare("UPDATE lease_cois SET insurer = ?, policy_ref = ?, expiry_date = ? WHERE id = ?")
      .run(coi.insurer, coi.policyRef ?? null, coi.expiryDate, id);
  }

  private mapDocument(row: Row): StoredDocument {
    return {
      id: str(row, "id"),
      title: strOrNull(row, "title"),
      originalFilename: str(row, "original_filename"),
      mimeType: str(row, "mime_type"),
      sizeBytes: asInt(row.size_bytes),
      storageKey: str(row, "storage_key"),
      category: str(row, "category") as StoredDocument["category"],
      notes: strOrNull(row, "notes"),
      createdAt: str(row, "created_at"),
    };
  }

  private mapDocumentLink(row: Row): DocumentLink {
    return {
      id: str(row, "id"),
      documentId: str(row, "document_id"),
      targetType: str(row, "target_type") as DocumentLink["targetType"],
      targetId: str(row, "target_id"),
      createdAt: str(row, "created_at"),
    };
  }

  private mapReviewItem(row: Row): ReviewQueueItem {
    const extracted = parseJsonColumn(row.extracted_fields_json);
    const reviewed = parseJsonColumn(row.reviewed_fields_json);
    return {
      id: str(row, "id"),
      documentId: str(row, "document_id"),
      providerName: str(row, "provider_name"),
      status: str(row, "status") as ReviewQueueItem["status"],
      suggestedAction: str(row, "suggested_action") as ReviewQueueItem["suggestedAction"],
      rawText: strOrNull(row, "raw_text"),
      extractedFields: extracted && typeof extracted === "object" && !Array.isArray(extracted) ? (extracted as Record<string, unknown>) : {},
      reviewedFields:
        reviewed && typeof reviewed === "object" && !Array.isArray(reviewed) ? (reviewed as Record<string, unknown>) : null,
      confidence: row.confidence === null || row.confidence === undefined ? null : Number(row.confidence),
      appliedRecordType: (strOrNull(row, "applied_record_type") as ReviewQueueItem["appliedRecordType"]) ?? null,
      appliedRecordId: strOrNull(row, "applied_record_id"),
      createdAt: str(row, "created_at"),
      reviewedAt: strOrNull(row, "reviewed_at"),
    };
  }

  private expenseTouchesProperty(expense: Expense, propertyId: string): boolean {
    if (expense.scopeType === "property" && expense.scopeId === propertyId) {
      return true;
    }
    if (expense.scopeType === "space") {
      const space = this.getSpace(expense.scopeId);
      if (space?.propertyId === propertyId) {
        return true;
      }
    }
    return expense.allocations.some((row) => this.getSpace(row.spaceId)?.propertyId === propertyId);
  }

  private expenseTouchesEntity(expense: Expense, entityId: string): boolean {
    if (expense.scopeType === "entity" && expense.scopeId === entityId) {
      return true;
    }
    if (expense.scopeType === "property") {
      return this.getProperty(expense.scopeId)?.entityId === entityId;
    }
    if (expense.scopeType === "space") {
      const space = this.getSpace(expense.scopeId);
      if (!space) {
        return false;
      }
      return this.getProperty(space.propertyId)?.entityId === entityId;
    }
    return expense.allocations.some((row) => {
      const space = this.getSpace(row.spaceId);
      return space ? this.getProperty(space.propertyId)?.entityId === entityId : false;
    });
  }

  private replaceTenantPeople(tenant: Tenant): void {
    this.db.prepare("DELETE FROM tenant_contacts WHERE tenant_id = ?").run(tenant.id);
    this.db.prepare("DELETE FROM tenant_guarantors WHERE tenant_id = ?").run(tenant.id);
    const insertContact = this.db.prepare(
      "INSERT INTO tenant_contacts (id, tenant_id, name, email, phone, role) VALUES (?, ?, ?, ?, ?, ?)",
    );
    tenant.contacts.forEach((contact, index) => {
      insertContact.run(`${tenant.id}-c${index}`, tenant.id, contact.name, contact.email ?? null, contact.phone ?? null, contact.role ?? null);
    });
    const insertGuarantor = this.db.prepare(
      "INSERT INTO tenant_guarantors (id, tenant_id, name, email, phone) VALUES (?, ?, ?, ?, ?)",
    );
    tenant.guarantors.forEach((guarantor, index) => {
      insertGuarantor.run(`${tenant.id}-g${index}`, tenant.id, guarantor.name, guarantor.email ?? null, guarantor.phone ?? null);
    });
  }

  private replaceLeaseChildren(lease: Lease): void {
    this.db.prepare("DELETE FROM lease_spaces WHERE lease_id = ?").run(lease.id);
    this.db.prepare("DELETE FROM lease_escalations WHERE lease_id = ?").run(lease.id);
    this.db.prepare("DELETE FROM lease_cois WHERE lease_id = ?").run(lease.id);
    const insertSpace = this.db.prepare("INSERT INTO lease_spaces (lease_id, space_id) VALUES (?, ?)");
    for (const spaceId of lease.spaceIds) {
      insertSpace.run(lease.id, spaceId);
    }
    const insertEsc = this.db.prepare(
      "INSERT INTO lease_escalations (id, lease_id, effective_date, monthly_rent_cents) VALUES (?, ?, ?, ?)",
    );
    lease.escalations.forEach((row, index) => {
      insertEsc.run(`${lease.id}-e${index}`, lease.id, row.effectiveDate, row.monthlyRentCents);
    });
    const insertCoi = this.db.prepare(
      "INSERT INTO lease_cois (id, lease_id, insurer, policy_ref, expiry_date) VALUES (?, ?, ?, ?, ?)",
    );
    lease.cois.forEach((row, index) => {
      insertCoi.run(`${lease.id}-i${index}`, lease.id, row.insurer, row.policyRef ?? null, row.expiryDate);
    });
  }

  private replaceAllocations(expense: Expense): void {
    this.db.prepare("DELETE FROM expense_allocations WHERE expense_id = ?").run(expense.id);
    const insert = this.db.prepare(
      "INSERT INTO expense_allocations (id, expense_id, space_id, percentage_bps) VALUES (?, ?, ?, ?)",
    );
    expense.allocations.forEach((row, index) => {
      insert.run(`${expense.id}-a${index}`, expense.id, row.spaceId, row.percentageBps);
    });
  }

  private hydrateTenant(row: Row): Tenant {
    const id = str(row, "id");
    const contacts = this.db
      .prepare("SELECT name, email, phone, role FROM tenant_contacts WHERE tenant_id = ? ORDER BY id")
      .all(id)
      .map((item) => {
        const contact = item as Row;
        return {
          name: str(contact, "name"),
          email: strOrNull(contact, "email"),
          phone: strOrNull(contact, "phone"),
          role: strOrNull(contact, "role"),
        } satisfies TenantContact;
      });
    const guarantors = this.db
      .prepare("SELECT name, email, phone FROM tenant_guarantors WHERE tenant_id = ? ORDER BY id")
      .all(id)
      .map((item) => {
        const guarantor = item as Row;
        return {
          name: str(guarantor, "name"),
          email: strOrNull(guarantor, "email"),
          phone: strOrNull(guarantor, "phone"),
        } satisfies TenantGuarantor;
      });
    return {
      id,
      tenantType: str(row, "tenant_type") as TenantType,
      name: str(row, "name"),
      contacts,
      guarantors,
    };
  }

  private hydrateLease(row: Row): Lease {
    const id = str(row, "id");
    const spaceIds = this.db
      .prepare("SELECT space_id FROM lease_spaces WHERE lease_id = ? ORDER BY space_id")
      .all(id)
      .map((item) => str(item as Row, "space_id"));
    const escalations = this.db
      .prepare("SELECT effective_date, monthly_rent_cents FROM lease_escalations WHERE lease_id = ? ORDER BY effective_date, id")
      .all(id)
      .map((item) => {
        const esc = item as Row;
        return { effectiveDate: str(esc, "effective_date"), monthlyRentCents: asInt(esc.monthly_rent_cents) } satisfies LeaseEscalation;
      });
    const cois = this.db
      .prepare("SELECT insurer, policy_ref, expiry_date FROM lease_cois WHERE lease_id = ? ORDER BY expiry_date, id")
      .all(id)
      .map((item) => {
        const coi = item as Row;
        return {
          insurer: str(coi, "insurer"),
          policyRef: strOrNull(coi, "policy_ref"),
          expiryDate: str(coi, "expiry_date"),
        } satisfies LeaseCoi;
      });
    return {
      id,
      tenantId: str(row, "tenant_id"),
      spaceIds,
      leaseType: str(row, "lease_type") as LeaseType,
      status: str(row, "status") as LeaseStatus,
      monthlyRentCents: asInt(row.monthly_rent_cents),
      currency: str(row, "currency"),
      startDate: str(row, "start_date"),
      endDate: strOrNull(row, "end_date"),
      renewalNoticeDays: row.renewal_notice_days === null || row.renewal_notice_days === undefined ? null : asInt(row.renewal_notice_days),
      terminationNoticeDays:
        row.termination_notice_days === null || row.termination_notice_days === undefined ? null : asInt(row.termination_notice_days),
      camNnnPassThrough: asBool(row.cam_nnn_pass_through),
      escalations,
      cois,
    };
  }

  private hydrateExpense(row: Row): Expense {
    const id = str(row, "id");
    const allocations = this.db
      .prepare("SELECT space_id, percentage_bps FROM expense_allocations WHERE expense_id = ? ORDER BY id")
      .all(id)
      .map((item) => {
        const alloc = item as Row;
        return { spaceId: str(alloc, "space_id"), percentageBps: asInt(alloc.percentage_bps) } satisfies ExpenseAllocation;
      });
    return {
      id,
      scopeType: str(row, "scope_type") as ExpenseScope,
      scopeId: str(row, "scope_id"),
      category: str(row, "category") as ExpenseCategory,
      classification: str(row, "classification") as ExpenseClass,
      frequency: str(row, "frequency") as ExpenseFrequency,
      amountCents: asInt(row.amount_cents),
      currency: str(row, "currency"),
      incurredDate: str(row, "incurred_date"),
      vendorName: strOrNull(row, "vendor_name"),
      vendorContact: strOrNull(row, "vendor_contact"),
      allocations,
    };
  }

  private mapEntity(row: Row): Entity {
    return { id: str(row, "id"), name: str(row, "name") };
  }

  private mapProperty(row: Row): Property {
    return {
      id: str(row, "id"),
      entityId: str(row, "entity_id"),
      name: str(row, "name"),
      propertyType: str(row, "property_type") as PropertyType,
      latitude: numOrNull(row, "latitude"),
      longitude: numOrNull(row, "longitude"),
      geometryGeoJson: parseJsonColumn(row.geometry_geojson),
      areaSqMeters: numOrNull(row, "area_sq_meters"),
      areaSqFt: null,
      areaAcres: null,
    };
  }

  private mapSpace(row: Row): Space {
    return {
      id: str(row, "id"),
      propertyId: str(row, "property_id"),
      parentSpaceId: strOrNull(row, "parent_space_id"),
      name: str(row, "name"),
      description: str(row, "description"),
      spaceType: str(row, "space_type") as PropertyType,
      status: str(row, "status") as SpaceStatus,
      effectiveFrom: str(row, "effective_from"),
      effectiveTo: strOrNull(row, "effective_to"),
      isExclusive: asBool(row.is_exclusive),
      geometryGeoJson: parseJsonColumn(row.geometry_geojson),
      blueprintOverlayJson: parseJsonColumn(row.blueprint_overlay_json),
      areaSqMeters: numOrNull(row, "area_sq_meters"),
      areaSqFt: null,
      areaAcres: null,
    };
  }

  private mapPayment(row: Row): Payment {
    return {
      id: str(row, "id"),
      leaseId: str(row, "lease_id"),
      expectedAmountCents: asInt(row.expected_amount_cents),
      receivedAmountCents: asInt(row.received_amount_cents),
      currency: str(row, "currency"),
      dueDate: str(row, "due_date"),
      receivedDate: strOrNull(row, "received_date"),
      method: str(row, "method") as PaymentMethod,
      status: str(row, "status") as PaymentStatus,
      reference: strOrNull(row, "reference"),
    };
  }

  private mapDeposit(row: Row): Deposit {
    return {
      id: str(row, "id"),
      leaseId: str(row, "lease_id"),
      amountCents: asInt(row.amount_cents),
      currency: str(row, "currency"),
      receivedDate: strOrNull(row, "received_date"),
      status: str(row, "status") as DepositStatus,
    };
  }
}
