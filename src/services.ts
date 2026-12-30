import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "./db/database.js";
import { Repository } from "./db/repository.js";
import { buildDashboard } from "./domain/dashboard.js";
import { optionalDate, requireDate, todayUtc } from "./domain/dates.js";
import {
  decodeBase64,
  matchesSearch,
  newStorageKey,
  optionalReviewAction,
  requireCategory,
  requireMimeType,
  requireNonNegativeCents,
  requireReviewAction,
  requireTargetType,
  sanitizeDownloadFilename,
  type DocumentTargetType,
} from "./domain/documents.js";
import { badRequest, conflict, notFound } from "./domain/errors.js";
import {
  areaFromSqMeters,
  computeArea,
  geometryCentroid,
  isMappedGeometry,
  parseAreaGeometry,
  splitGeometry,
  tryComputeArea,
  type AreaResult,
} from "./domain/geometry.js";
import { buildHierarchy } from "./domain/hierarchy.js";
import { newId } from "./domain/ids.js";
import { assertNoExclusiveOverlap, leaseCoversSplitDate } from "./domain/leases.js";
import { requireBps, requireCents, requireCurrency } from "./domain/money.js";
import { computeReminders } from "./domain/reminders.js";
import {
  DEPOSIT_STATUSES,
  EXPENSE_CATEGORIES,
  EXPENSE_CLASSES,
  EXPENSE_FREQUENCIES,
  EXPENSE_SCOPES,
  LEASE_STATUSES,
  LEASE_TYPES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PROPERTY_TYPES,
  TENANT_TYPES,
  optionalBoolean,
  optionalEnum,
  optionalInt,
  optionalJsonValue,
  optionalString,
  optionalText,
  requireBoolean,
  requireEnum,
  requireObject,
  requireString,
} from "./domain/validate.js";
import { createOcrAdapter, type OcrAdapter, type ReviewAction } from "./ocr/index.js";
import { createStorageAdapter, type StorageAdapter } from "./storage/index.js";
import type {
  Deposit,
  DocumentLink,
  DocumentRecord,
  Entity,
  Expense,
  ExpenseAllocation,
  Lease,
  LeaseCoi,
  LeaseEscalation,
  Payment,
  Property,
  ReviewQueueItem,
  ReviewQueueListItem,
  Space,
  StoredDocument,
  Tenant,
  TenantContact,
  TenantGuarantor,
} from "./types.js";

export interface ServiceAdapters {
  storage?: StorageAdapter;
  ocr?: OcrAdapter;
}

export class Services {
  readonly repo: Repository;
  readonly storage: StorageAdapter;
  readonly ocr: OcrAdapter;

  constructor(
    private readonly db: DatabaseSync,
    adapters: ServiceAdapters = {},
  ) {
    this.repo = new Repository(db);
    this.storage = createStorageAdapter(process.env, adapters.storage);
    this.ocr = createOcrAdapter(process.env, adapters.ocr);
  }

  listEntities(): Entity[] {
    return this.repo.listEntities();
  }

  getEntity(id: string): Entity {
    const entity = this.repo.getEntity(id);
    if (!entity) {
      throw notFound("Entity not found");
    }
    return entity;
  }

  createEntity(body: unknown): Entity {
    const input = requireObject(body);
    const entity = { id: newId(), name: requireString(input.name, "name") };
    this.repo.insertEntity(entity);
    return entity;
  }

  patchEntity(id: string, body: unknown): Entity {
    const current = this.getEntity(id);
    const input = requireObject(body);
    const entity = { ...current, name: input.name === undefined ? current.name : requireString(input.name, "name") };
    this.repo.updateEntity(entity);
    return entity;
  }

  listProperties(entityId?: string): Property[] {
    if (entityId && !this.repo.getEntity(entityId)) {
      throw notFound("Entity not found");
    }
    return this.repo.listProperties(entityId).map((property) => presentProperty(property));
  }

  getProperty(id: string): Property {
    const property = this.repo.getProperty(id);
    if (!property) {
      throw notFound("Property not found");
    }
    return presentProperty(property);
  }

  createProperty(body: unknown): Property {
    const input = requireObject(body);
    const entityId = requireString(input.entityId, "entityId");
    if (!this.repo.getEntity(entityId)) {
      throw badRequest("entityId must refer to an existing entity");
    }
    const property: Property = {
      id: newId(),
      entityId,
      name: requireString(input.name, "name"),
      propertyType: requireEnum(input.propertyType, "propertyType", PROPERTY_TYPES),
      latitude: null,
      longitude: null,
      geometryGeoJson: null,
      areaSqMeters: null,
      areaSqFt: null,
      areaAcres: null,
    };
    this.repo.insertProperty(property);
    return presentProperty(property);
  }

  patchProperty(id: string, body: unknown): Property {
    const current = this.getProperty(id);
    const input = requireObject(body);
    const entityId = input.entityId === undefined ? current.entityId : requireString(input.entityId, "entityId");
    if (!this.repo.getEntity(entityId)) {
      throw badRequest("entityId must refer to an existing entity");
    }
    const property: Property = {
      ...current,
      entityId,
      name: input.name === undefined ? current.name : requireString(input.name, "name"),
      propertyType:
        input.propertyType === undefined ? current.propertyType : requireEnum(input.propertyType, "propertyType", PROPERTY_TYPES),
    };
    this.repo.updateProperty(property);
    return presentProperty(property);
  }

  listSpaces(propertyId: string | undefined, includeRetired: boolean): Space[] {
    if (propertyId && !this.repo.getProperty(propertyId)) {
      throw notFound("Property not found");
    }
    return this.repo.listSpaces(propertyId, includeRetired).map((space) => presentSpace(space));
  }

  getSpace(id: string): Space {
    const space = this.repo.getSpace(id);
    if (!space) {
      throw notFound("Space not found");
    }
    return presentSpace(space);
  }

  createSpace(body: unknown): Space {
    const input = requireObject(body);
    const propertyId = requireString(input.propertyId, "propertyId");
    const property = this.repo.getProperty(propertyId);
    if (!property) {
      throw badRequest("propertyId must refer to an existing property");
    }
    const parentSpaceId = optionalString(input.parentSpaceId, "parentSpaceId");
    if (parentSpaceId) {
      const parent = this.repo.getSpace(parentSpaceId);
      if (!parent) {
        throw badRequest("parentSpaceId must refer to an existing space");
      }
      if (parent.propertyId !== propertyId) {
        throw badRequest("parent space must belong to the same property");
      }
    }
    const space: Space = {
      id: newId(),
      propertyId,
      parentSpaceId,
      name: requireString(input.name, "name"),
      description: optionalText(input.description, "description"),
      spaceType: optionalEnum(input.spaceType, "spaceType", PROPERTY_TYPES, property.propertyType),
      status: "active",
      effectiveFrom: input.effectiveFrom === undefined ? todayUtc() : requireDate(input.effectiveFrom, "effectiveFrom"),
      effectiveTo: null,
      isExclusive: optionalBoolean(input.isExclusive, "isExclusive", true),
      geometryGeoJson: optionalJsonValue(input.geometryGeoJson, "geometryGeoJson"),
      blueprintOverlayJson: optionalJsonValue(input.blueprintOverlayJson, "blueprintOverlayJson"),
      ...legacyAreaFields(optionalJsonValue(input.geometryGeoJson, "geometryGeoJson")),
    };
    this.repo.insertSpace(space);
    return presentSpace(space);
  }

  patchSpace(id: string, body: unknown): Space {
    const current = this.getSpace(id);
    const input = requireObject(body);
    if (input.status !== undefined && input.status !== current.status) {
      if (input.status !== "retired") {
        throw badRequest("Space status can only change by retiring with an effectiveTo date");
      }
      if (current.status === "retired") {
        throw badRequest("Space is already retired");
      }
    }
    const retiring = input.status === "retired" && current.status !== "retired";
    const effectiveTo = retiring
      ? requireDate(input.effectiveTo, "effectiveTo")
      : input.effectiveTo === undefined
        ? current.effectiveTo
        : optionalDate(input.effectiveTo, "effectiveTo");
    if (retiring && !effectiveTo) {
      throw badRequest("effectiveTo is required when retiring a space");
    }
    if (!retiring && input.status === undefined && input.effectiveTo !== undefined && current.status !== "retired") {
      throw badRequest("effectiveTo can only be set when retiring a space");
    }
    const space: Space = {
      ...current,
      name: input.name === undefined ? current.name : requireString(input.name, "name"),
      description: input.description === undefined ? current.description : optionalText(input.description, "description"),
      spaceType: input.spaceType === undefined ? current.spaceType : requireEnum(input.spaceType, "spaceType", PROPERTY_TYPES),
      status: retiring ? "retired" : current.status,
      effectiveFrom: input.effectiveFrom === undefined ? current.effectiveFrom : requireDate(input.effectiveFrom, "effectiveFrom"),
      effectiveTo: retiring ? effectiveTo : current.effectiveTo,
      isExclusive: input.isExclusive === undefined ? current.isExclusive : requireBoolean(input.isExclusive, "isExclusive"),
      geometryGeoJson: input.geometryGeoJson === undefined ? current.geometryGeoJson : optionalJsonValue(input.geometryGeoJson, "geometryGeoJson"),
      blueprintOverlayJson:
        input.blueprintOverlayJson === undefined
          ? current.blueprintOverlayJson
          : optionalJsonValue(input.blueprintOverlayJson, "blueprintOverlayJson"),
      ...(input.geometryGeoJson === undefined
        ? { areaSqMeters: current.areaSqMeters, areaSqFt: current.areaSqFt, areaAcres: current.areaAcres }
        : legacyAreaFields(optionalJsonValue(input.geometryGeoJson, "geometryGeoJson"))),
    };
    this.repo.updateSpace(space);
    return presentSpace(space);
  }

  splitSpace(id: string, body: unknown): { parent: Space; children: Space[] } {
    const space = this.getSpace(id);
    const input = requireObject(body);
    const effectiveDate = requireDate(input.effectiveDate, "effectiveDate");
    if (!Array.isArray(input.children) || input.children.length < 2) {
      throw badRequest("children must contain at least two spaces");
    }
    const childrenInput = input.children.map((child, index) => {
      const row = requireObject(child, `children[${index}] must be an object`);
      return {
        name: requireString(row.name, `children[${index}].name`),
        description: optionalText(row.description, `children[${index}].description`),
        spaceType: optionalEnum(row.spaceType, `children[${index}].spaceType`, PROPERTY_TYPES, space.spaceType),
        isExclusive: optionalBoolean(row.isExclusive, `children[${index}].isExclusive`, space.isExclusive),
        geometryGeoJson: row.geometryGeoJson === undefined ? undefined : optionalJsonValue(row.geometryGeoJson, `children[${index}].geometryGeoJson`),
      };
    });
    const hasCutLine = input.cutLine !== undefined && input.cutLine !== null;
    const childHasGeometry = childrenInput.some((child) => child.geometryGeoJson !== undefined);
    if (hasCutLine && childHasGeometry) {
      throw badRequest("Provide either cutLine or child geometryGeoJson, not both");
    }
    if (hasCutLine && childrenInput.length !== 2) {
      throw badRequest("cutLine splits require exactly two children");
    }
    if (space.status === "retired") {
      throw conflict("This space is already retired and cannot be split");
    }
    const overlapping = this.repo.allLeases().some((lease) => leaseCoversSplitDate(lease, space, effectiveDate));
    if (overlapping) {
      throw conflict("This space has an active lease and cannot be split");
    }
    let childGeometries: Array<unknown | null> = childrenInput.map((child) =>
      child.geometryGeoJson === undefined ? null : child.geometryGeoJson,
    );
    if (hasCutLine) {
      if (!isMappedGeometry(space.geometryGeoJson)) {
        throw badRequest("cutLine requires a mapped space with valid polygon geometry");
      }
      const preview = splitGeometry(space.geometryGeoJson, input.cutLine);
      childGeometries = preview.polygons;
    } else {
      childGeometries = childrenInput.map((child) => {
        if (child.geometryGeoJson === undefined || child.geometryGeoJson === null) {
          return null;
        }
        parseAreaGeometry(child.geometryGeoJson);
        computeArea(child.geometryGeoJson);
        return child.geometryGeoJson;
      });
    }
    return withTransaction(this.db, () => {
      const parent: Space = { ...space, status: "retired", effectiveTo: effectiveDate };
      this.repo.updateSpace(parent);
      const children = childrenInput.map((child, index) => {
        const geometry = childGeometries[index] ?? null;
        const created: Space = {
          id: newId(),
          propertyId: space.propertyId,
          parentSpaceId: space.id,
          name: child.name,
          description: child.description,
          spaceType: child.spaceType,
          status: "active",
          effectiveFrom: effectiveDate,
          effectiveTo: null,
          isExclusive: child.isExclusive,
          geometryGeoJson: geometry,
          blueprintOverlayJson: null,
          ...legacyAreaFields(geometry),
        };
        this.repo.insertSpace(created);
        return presentSpace(created);
      });
      return { parent: presentSpace(parent), children };
    });
  }

  listTenants(): Tenant[] {
    return this.repo.listTenants();
  }

  getTenant(id: string): Tenant {
    const tenant = this.repo.getTenant(id);
    if (!tenant) {
      throw notFound("Tenant not found");
    }
    return tenant;
  }

  createTenant(body: unknown): Tenant {
    const tenant = this.parseTenant(newId(), body, null);
    this.repo.insertTenant(tenant);
    return tenant;
  }

  patchTenant(id: string, body: unknown): Tenant {
    const current = this.getTenant(id);
    const tenant = this.parseTenant(id, body, current);
    this.repo.updateTenant(tenant);
    return tenant;
  }

  listLeases(filters: { spaceId?: string; tenantId?: string; status?: string }): Lease[] {
    return this.repo.listLeases(filters);
  }

  getLease(id: string): Lease {
    const lease = this.repo.getLease(id);
    if (!lease) {
      throw notFound("Lease not found");
    }
    return lease;
  }

  createLease(body: unknown): Lease {
    const lease = this.parseLease(newId(), body, null);
    this.assertLeaseIntegrity(lease);
    this.repo.insertLease(lease);
    return lease;
  }

  patchLease(id: string, body: unknown): Lease {
    const current = this.getLease(id);
    const lease = this.parseLease(id, body, current);
    this.assertLeaseIntegrity(lease);
    this.repo.updateLease(lease);
    return lease;
  }

  listPayments(filters: { leaseId?: string; status?: string; from?: string; to?: string }): Payment[] {
    return this.repo.listPayments(filters);
  }

  createPayment(body: unknown): Payment {
    const payment = this.parsePayment(newId(), body, null);
    this.repo.insertPayment(payment);
    return payment;
  }

  patchPayment(id: string, body: unknown): Payment {
    const current = this.repo.getPayment(id);
    if (!current) {
      throw notFound("Payment not found");
    }
    const payment = this.parsePayment(id, body, current);
    this.repo.updatePayment(payment);
    return payment;
  }

  listDeposits(leaseId?: string): Deposit[] {
    return this.repo.listDeposits(leaseId);
  }

  createDeposit(body: unknown): Deposit {
    const deposit = this.parseDeposit(newId(), body, null);
    this.repo.insertDeposit(deposit);
    return deposit;
  }

  patchDeposit(id: string, body: unknown): Deposit {
    const current = this.repo.getDeposit(id);
    if (!current) {
      throw notFound("Deposit not found");
    }
    const deposit = this.parseDeposit(id, body, current);
    this.repo.updateDeposit(deposit);
    return deposit;
  }

  listExpenses(filters: { entityId?: string; propertyId?: string; spaceId?: string; from?: string; to?: string }): Expense[] {
    return this.repo.listExpenses(filters);
  }

  getExpense(id: string): Expense {
    const expense = this.repo.getExpense(id);
    if (!expense) {
      throw notFound("Expense not found");
    }
    return expense;
  }

  createExpense(body: unknown): Expense {
    const expense = this.parseExpense(newId(), body, null);
    this.repo.insertExpense(expense);
    return expense;
  }

  patchExpense(id: string, body: unknown): Expense {
    const current = this.getExpense(id);
    const expense = this.parseExpense(id, body, current);
    this.repo.updateExpense(expense);
    return expense;
  }

  putPropertyGeometry(id: string, body: unknown): Property {
    const current = this.repo.getProperty(id);
    if (!current) {
      throw notFound("Property not found");
    }
    const input = requireObject(body);
    const latitude = input.latitude === undefined ? current.latitude : optionalCoordinate(input.latitude, "latitude", -90, 90);
    const longitude =
      input.longitude === undefined ? current.longitude : optionalCoordinate(input.longitude, "longitude", -180, 180);
    let geometryGeoJson = current.geometryGeoJson;
    let areaSqMeters = current.areaSqMeters;
    if (input.geometryGeoJson !== undefined) {
      if (input.geometryGeoJson === null) {
        geometryGeoJson = null;
        areaSqMeters = null;
      } else {
        const parsed = parseAreaGeometry(input.geometryGeoJson);
        const area = computeArea(parsed);
        geometryGeoJson = parsed;
        areaSqMeters = area.areaSqMeters;
      }
    }
    const property: Property = {
      ...current,
      latitude,
      longitude,
      geometryGeoJson,
      areaSqMeters,
      areaSqFt: null,
      areaAcres: null,
    };
    this.repo.updateProperty(property);
    return presentProperty(property);
  }

  putSpaceGeometry(id: string, body: unknown): Space {
    const current = this.repo.getSpace(id);
    if (!current) {
      throw notFound("Space not found");
    }
    const input = requireObject(body);
    if (!("geometryGeoJson" in input)) {
      throw badRequest("geometryGeoJson is required");
    }
    let geometryGeoJson: unknown | null = null;
    let areaSqMeters: number | null = null;
    if (input.geometryGeoJson !== null) {
      const parsed = parseAreaGeometry(input.geometryGeoJson);
      const area = computeArea(parsed);
      geometryGeoJson = parsed;
      areaSqMeters = area.areaSqMeters;
    }
    const space: Space = {
      ...current,
      geometryGeoJson,
      areaSqMeters,
      areaSqFt: null,
      areaAcres: null,
    };
    this.repo.updateSpace(space);
    return presentSpace(space);
  }

  geometryArea(body: unknown): AreaResult {
    const input = requireObject(body);
    return computeArea(input.geometryGeoJson);
  }

  geometrySplitPreview(body: unknown) {
    const input = requireObject(body);
    return splitGeometry(input.geometryGeoJson, input.cutLine);
  }

  mapConfig(env: NodeJS.ProcessEnv = process.env) {
    const streetTileUrl = optionalEnv(env.SYS_STREET_TILE_URL);
    const satelliteTileUrl = optionalEnv(env.SYS_SATELLITE_TILE_URL);
    const requested = (env.SYS_DEFAULT_BASEMAP ?? "offline").trim().toLowerCase();
    let defaultBasemap: "street" | "satellite" | "offline" = "offline";
    if (requested === "street" && streetTileUrl) {
      defaultBasemap = "street";
    } else if (requested === "satellite" && satelliteTileUrl) {
      defaultBasemap = "satellite";
    } else if (requested === "offline" || requested === "") {
      defaultBasemap = "offline";
    }
    const points: Array<{ latitude: number; longitude: number }> = [];
    for (const property of this.repo.listProperties()) {
      if (property.latitude !== null && property.longitude !== null) {
        points.push({ latitude: property.latitude, longitude: property.longitude });
        continue;
      }
      const centroid = geometryCentroid(property.geometryGeoJson);
      if (centroid) {
        points.push(centroid);
      }
    }
    const defaultCenter: [number, number] = points.length
      ? [
          points.reduce((sum, point) => sum + point.latitude, 0) / points.length,
          points.reduce((sum, point) => sum + point.longitude, 0) / points.length,
        ]
      : [0, 0];
    return {
      streetTileUrl,
      satelliteTileUrl,
      defaultCenter,
      defaultZoom: points.length ? 16 : 2,
      defaultBasemap,
    };
  }

  mapFeatures(query: { entityId?: string; propertyId?: string; spaceType?: string; includeRetired: boolean }) {
    if (query.entityId && !this.repo.getEntity(query.entityId)) {
      throw notFound("Entity not found");
    }
    if (query.propertyId && !this.repo.getProperty(query.propertyId)) {
      throw notFound("Property not found");
    }
    if (query.spaceType) {
      requireEnum(query.spaceType, "spaceType", PROPERTY_TYPES);
    }
    const properties = this.repo.listProperties(query.entityId).filter((property) => {
      if (query.propertyId && property.id !== query.propertyId) {
        return false;
      }
      if (query.spaceType && property.propertyType !== query.spaceType) {
        return false;
      }
      return property.geometryGeoJson !== null || (property.latitude !== null && property.longitude !== null);
    });
    const spaces = this.repo.listSpaces(query.propertyId, query.includeRetired).filter((space) => {
      const property = this.repo.getProperty(space.propertyId);
      if (!property) {
        return false;
      }
      if (query.entityId && property.entityId !== query.entityId) {
        return false;
      }
      if (query.spaceType && space.spaceType !== query.spaceType) {
        return false;
      }
      return true;
    });
    const leases = this.repo.allLeases();
    const tenants = new Map(this.repo.listTenants().map((tenant) => [tenant.id, tenant]));
    const features: unknown[] = [];
    for (const property of properties) {
      const geometry = isMappedGeometry(property.geometryGeoJson)
        ? parseAreaGeometry(property.geometryGeoJson)
        : property.longitude !== null && property.latitude !== null
          ? { type: "Point", coordinates: [property.longitude, property.latitude] }
          : null;
      if (!geometry) {
        continue;
      }
      const area = isMappedGeometry(property.geometryGeoJson)
        ? tryComputeArea(property.geometryGeoJson) ?? areaOrNull(property.areaSqMeters)
        : areaOrNull(property.areaSqMeters);
      features.push({
        type: "Feature",
        geometry,
        properties: {
          featureType: "property",
          id: property.id,
          propertyId: property.id,
          entityId: property.entityId,
          name: property.name,
          spaceType: property.propertyType,
          status: "active",
          occupancyStatus: "vacant",
          statusLabel: "VACANT",
          areaSqMeters: area?.areaSqMeters ?? null,
          areaSqFt: area?.areaSqFt ?? null,
          areaAcres: area?.areaAcres ?? null,
          description: "",
          agreements: [],
        },
      });
    }
    const unmappedSpaces: unknown[] = [];
    for (const space of spaces) {
      const property = this.repo.getProperty(space.propertyId);
      if (!property) {
        continue;
      }
      const metadata = spaceMapMetadata(space, property, leases, tenants);
      if (isMappedGeometry(space.geometryGeoJson)) {
        features.push({
          type: "Feature",
          geometry: parseAreaGeometry(space.geometryGeoJson),
          properties: metadata,
        });
      } else {
        unmappedSpaces.push(metadata);
      }
    }
    return { type: "FeatureCollection", features, unmappedSpaces };
  }

  hierarchy() {
    return buildHierarchy(this.repo);
  }

  dashboard(query: { entityId?: string; propertyId?: string; spaceType?: string; from?: string; to?: string }) {
    if (query.entityId && !this.repo.getEntity(query.entityId)) {
      throw notFound("Entity not found");
    }
    if (query.propertyId && !this.repo.getProperty(query.propertyId)) {
      throw notFound("Property not found");
    }
    if (query.spaceType) {
      requireEnum(query.spaceType, "spaceType", PROPERTY_TYPES);
    }
    if (query.from) {
      requireDate(query.from, "from");
    }
    if (query.to) {
      requireDate(query.to, "to");
    }
    return buildDashboard(this.repo, { ...query, today: todayUtc() });
  }

  reminders(asOfRaw?: string, windowDaysRaw?: string) {
    const asOf = asOfRaw ? requireDate(asOfRaw, "asOf") : todayUtc();
    let windowDays = 30;
    if (windowDaysRaw !== undefined) {
      const parsed = Number(windowDaysRaw);
      if (!Number.isInteger(parsed) || parsed < 0) {
        throw badRequest("windowDays must be a non-negative integer");
      }
      windowDays = parsed;
    }
    return computeReminders(this.repo.allLeases(), this.repo.allPayments(), asOf, windowDays);
  }

  private parseTenant(id: string, body: unknown, current: Tenant | null): Tenant {
    const input = requireObject(body);
    return {
      id,
      tenantType:
        input.tenantType === undefined
          ? current?.tenantType ?? requireEnum(input.tenantType, "tenantType", TENANT_TYPES)
          : requireEnum(input.tenantType, "tenantType", TENANT_TYPES),
      name: input.name === undefined ? current?.name ?? requireString(input.name, "name") : requireString(input.name, "name"),
      contacts: input.contacts === undefined ? current?.contacts ?? [] : parseContacts(input.contacts),
      guarantors: input.guarantors === undefined ? current?.guarantors ?? [] : parseGuarantors(input.guarantors),
    };
  }

  private parseLease(id: string, body: unknown, current: Lease | null): Lease {
    const input = requireObject(body);
    const tenantId =
      input.tenantId === undefined ? current?.tenantId ?? requireString(input.tenantId, "tenantId") : requireString(input.tenantId, "tenantId");
    if (!this.repo.getTenant(tenantId)) {
      throw badRequest("tenantId must refer to an existing tenant");
    }
    const spaceIds = input.spaceIds === undefined ? current?.spaceIds : parseSpaceIds(input.spaceIds);
    if (!spaceIds || spaceIds.length < 1) {
      throw badRequest("spaceIds must contain at least one space");
    }
    for (const spaceId of spaceIds) {
      if (!this.repo.getSpace(spaceId)) {
        throw badRequest("Every spaceId must refer to an existing space");
      }
    }
    const startDate =
      input.startDate === undefined ? current?.startDate ?? requireDate(input.startDate, "startDate") : requireDate(input.startDate, "startDate");
    const endDate = input.endDate === undefined ? (current ? current.endDate : optionalDate(input.endDate, "endDate")) : optionalDate(input.endDate, "endDate");
    if (endDate && endDate < startDate) {
      throw badRequest("endDate must be on or after startDate");
    }
    return {
      id,
      tenantId,
      spaceIds,
      leaseType:
        input.leaseType === undefined
          ? current?.leaseType ?? requireEnum(input.leaseType, "leaseType", LEASE_TYPES)
          : requireEnum(input.leaseType, "leaseType", LEASE_TYPES),
      status: optionalEnum(input.status, "status", LEASE_STATUSES, current?.status ?? "active"),
      monthlyRentCents:
        input.monthlyRentCents === undefined
          ? current?.monthlyRentCents ?? requireCents(input.monthlyRentCents, "monthlyRentCents")
          : requireCents(input.monthlyRentCents, "monthlyRentCents"),
      currency: input.currency === undefined ? current?.currency ?? requireCurrency(input.currency) : requireCurrency(input.currency),
      startDate,
      endDate,
      renewalNoticeDays: input.renewalNoticeDays === undefined ? (current ? current.renewalNoticeDays : optionalInt(input.renewalNoticeDays, "renewalNoticeDays")) : optionalInt(input.renewalNoticeDays, "renewalNoticeDays"),
      terminationNoticeDays:
        input.terminationNoticeDays === undefined
          ? current
            ? current.terminationNoticeDays
            : optionalInt(input.terminationNoticeDays, "terminationNoticeDays")
          : optionalInt(input.terminationNoticeDays, "terminationNoticeDays"),
      camNnnPassThrough:
        input.camNnnPassThrough === undefined
          ? current?.camNnnPassThrough ?? false
          : requireBoolean(input.camNnnPassThrough, "camNnnPassThrough"),
      escalations: input.escalations === undefined ? current?.escalations ?? [] : parseEscalations(input.escalations),
      cois: input.cois === undefined ? current?.cois ?? [] : parseCois(input.cois),
    };
  }

  private assertLeaseIntegrity(lease: Lease): void {
    const spacesById = new Map(this.repo.allSpaces().map((space) => [space.id, space]));
    assertNoExclusiveOverlap(lease, this.repo.allLeases(), spacesById);
  }

  private parsePayment(id: string, body: unknown, current: Payment | null): Payment {
    const input = requireObject(body);
    const leaseId =
      input.leaseId === undefined ? current?.leaseId ?? requireString(input.leaseId, "leaseId") : requireString(input.leaseId, "leaseId");
    if (!this.repo.getLease(leaseId)) {
      throw badRequest("leaseId must refer to an existing lease");
    }
    const status = optionalEnum(input.status, "status", PAYMENT_STATUSES, current?.status ?? "expected");
    let receivedAmountCents =
      input.receivedAmountCents === undefined
        ? current?.receivedAmountCents ?? 0
        : requireCents(input.receivedAmountCents, "receivedAmountCents");
    if (status === "nsf") {
      receivedAmountCents = 0;
    }
    return {
      id,
      leaseId,
      expectedAmountCents:
        input.expectedAmountCents === undefined
          ? current?.expectedAmountCents ?? requireCents(input.expectedAmountCents, "expectedAmountCents")
          : requireCents(input.expectedAmountCents, "expectedAmountCents"),
      receivedAmountCents,
      currency: input.currency === undefined ? current?.currency ?? requireCurrency(input.currency) : requireCurrency(input.currency),
      dueDate: input.dueDate === undefined ? current?.dueDate ?? requireDate(input.dueDate, "dueDate") : requireDate(input.dueDate, "dueDate"),
      receivedDate: input.receivedDate === undefined ? (current ? current.receivedDate : optionalDate(input.receivedDate, "receivedDate")) : optionalDate(input.receivedDate, "receivedDate"),
      method:
        input.method === undefined
          ? current?.method ?? requireEnum(input.method, "method", PAYMENT_METHODS)
          : requireEnum(input.method, "method", PAYMENT_METHODS),
      status,
      reference: input.reference === undefined ? (current ? current.reference : optionalString(input.reference, "reference")) : optionalString(input.reference, "reference"),
    };
  }

  private parseDeposit(id: string, body: unknown, current: Deposit | null): Deposit {
    const input = requireObject(body);
    const leaseId =
      input.leaseId === undefined ? current?.leaseId ?? requireString(input.leaseId, "leaseId") : requireString(input.leaseId, "leaseId");
    if (!this.repo.getLease(leaseId)) {
      throw badRequest("leaseId must refer to an existing lease");
    }
    return {
      id,
      leaseId,
      amountCents:
        input.amountCents === undefined
          ? current?.amountCents ?? requireCents(input.amountCents, "amountCents")
          : requireCents(input.amountCents, "amountCents"),
      currency: input.currency === undefined ? current?.currency ?? requireCurrency(input.currency) : requireCurrency(input.currency),
      receivedDate:
        input.receivedDate === undefined ? (current ? current.receivedDate : optionalDate(input.receivedDate, "receivedDate")) : optionalDate(input.receivedDate, "receivedDate"),
      status: optionalEnum(input.status, "status", DEPOSIT_STATUSES, current?.status ?? "held"),
    };
  }

  private parseExpense(id: string, body: unknown, current: Expense | null): Expense {
    const input = requireObject(body);
    const scopeType =
      input.scopeType === undefined
        ? current?.scopeType ?? requireEnum(input.scopeType, "scopeType", EXPENSE_SCOPES)
        : requireEnum(input.scopeType, "scopeType", EXPENSE_SCOPES);
    const scopeId =
      input.scopeId === undefined ? current?.scopeId ?? requireString(input.scopeId, "scopeId") : requireString(input.scopeId, "scopeId");
    this.assertScopeExists(scopeType, scopeId);
    const allocations = input.allocations === undefined ? current?.allocations ?? [] : parseAllocations(input.allocations, this.repo);
    return {
      id,
      scopeType,
      scopeId,
      category:
        input.category === undefined
          ? current?.category ?? requireEnum(input.category, "category", EXPENSE_CATEGORIES)
          : requireEnum(input.category, "category", EXPENSE_CATEGORIES),
      classification:
        input.classification === undefined
          ? current?.classification ?? requireEnum(input.classification, "classification", EXPENSE_CLASSES)
          : requireEnum(input.classification, "classification", EXPENSE_CLASSES),
      frequency:
        input.frequency === undefined
          ? current?.frequency ?? requireEnum(input.frequency, "frequency", EXPENSE_FREQUENCIES)
          : requireEnum(input.frequency, "frequency", EXPENSE_FREQUENCIES),
      amountCents:
        input.amountCents === undefined
          ? current?.amountCents ?? requireCents(input.amountCents, "amountCents")
          : requireCents(input.amountCents, "amountCents"),
      currency: input.currency === undefined ? current?.currency ?? requireCurrency(input.currency) : requireCurrency(input.currency),
      incurredDate:
        input.incurredDate === undefined
          ? current?.incurredDate ?? requireDate(input.incurredDate, "incurredDate")
          : requireDate(input.incurredDate, "incurredDate"),
      vendorName: input.vendorName === undefined ? (current ? current.vendorName : optionalString(input.vendorName, "vendorName")) : optionalString(input.vendorName, "vendorName"),
      vendorContact:
        input.vendorContact === undefined
          ? current
            ? current.vendorContact
            : optionalString(input.vendorContact, "vendorContact")
          : optionalString(input.vendorContact, "vendorContact"),
      allocations,
    };
  }

  private assertScopeExists(scopeType: Expense["scopeType"], scopeId: string): void {
    if (scopeType === "entity" && !this.repo.getEntity(scopeId)) {
      throw badRequest("scopeId must refer to an existing entity");
    }
    if (scopeType === "property" && !this.repo.getProperty(scopeId)) {
      throw badRequest("scopeId must refer to an existing property");
    }
    if (scopeType === "space" && !this.repo.getSpace(scopeId)) {
      throw badRequest("scopeId must refer to an existing space");
    }
  }

  async createDocument(body: unknown): Promise<DocumentRecord & { reviewItem?: ReviewQueueItem }> {
    const input = requireObject(body);
    const fileName = requireString(input.fileName, "fileName");
    const mimeType = requireMimeType(input.mimeType);
    const category = requireCategory(input.category);
    const bytes = decodeBase64(input.contentBase64);
    const title = optionalString(input.title, "title");
    const notes = optionalString(input.notes, "notes");
    const attachments = parseAttachmentInputs(input.attachments);
    for (const attachment of attachments) {
      this.requireTarget(attachment.targetType, attachment.targetId);
    }
    const autoScan = optionalBoolean(input.autoScan, "autoScan", false);
    const storageKey = newStorageKey(mimeType);
    await this.storage.put(storageKey, bytes, mimeType);
    const document: StoredDocument = {
      id: newId(),
      title,
      originalFilename: fileName,
      mimeType,
      sizeBytes: bytes.length,
      storageKey,
      category,
      notes,
      createdAt: new Date().toISOString(),
    };
    try {
      withTransaction(this.db, () => {
        this.repo.insertDocument(document);
        for (const attachment of attachments) {
          this.repo.insertDocumentLink({
            id: newId(),
            documentId: document.id,
            targetType: attachment.targetType,
            targetId: attachment.targetId,
            createdAt: new Date().toISOString(),
          });
        }
      });
    } catch (error) {
      await this.storage.delete(storageKey);
      throw error;
    }
    const presented = this.presentDocument(document);
    if (!autoScan) {
      return presented;
    }
    const reviewItem = await this.scanDocument(document.id, {});
    return { ...presented, reviewItem };
  }

  listDocuments(query: { q?: string; category?: string; targetType?: string; targetId?: string }): DocumentRecord[] {
    if (query.category) {
      requireCategory(query.category);
    }
    if (query.targetType) {
      requireTargetType(query.targetType);
    }
    if ((query.targetType && !query.targetId) || (!query.targetType && query.targetId)) {
      throw badRequest("targetType and targetId must be provided together");
    }
    return this.repo
      .listDocuments()
      .filter((document) => {
        if (query.category && document.category !== query.category) {
          return false;
        }
        if (query.q && !matchesSearch([document.title, document.originalFilename, document.notes], query.q)) {
          return false;
        }
        if (query.targetType && query.targetId) {
          const links = this.repo.listDocumentLinks(document.id);
          return links.some((link) => link.targetType === query.targetType && link.targetId === query.targetId);
        }
        return true;
      })
      .map((document) => this.presentDocument(document));
  }

  getDocument(id: string): DocumentRecord & { reviewItems: ReviewQueueItem[] } {
    const document = this.requireDocument(id);
    return {
      ...this.presentDocument(document),
      reviewItems: this.repo.listReviewItemsForDocument(id),
    };
  }

  async getDocumentContent(
    id: string,
    download: boolean,
  ): Promise<{ bytes: Uint8Array; mimeType: string; filename: string; download: boolean }> {
    const document = this.requireDocument(id);
    const bytes = await this.storage.get(document.storageKey);
    if (!bytes) {
      throw notFound("Document content not found");
    }
    return {
      bytes,
      mimeType: document.mimeType,
      filename: sanitizeDownloadFilename(document.originalFilename),
      download,
    };
  }

  addDocumentLink(documentId: string, body: unknown): { link: DocumentLink; created: boolean } {
    this.requireDocument(documentId);
    const input = requireObject(body);
    const targetType = requireTargetType(input.targetType);
    const targetId = requireString(input.targetId, "targetId");
    this.requireTarget(targetType, targetId);
    const existing = this.repo.findDocumentLink(documentId, targetType, targetId);
    if (existing) {
      return { link: existing, created: false };
    }
    const link: DocumentLink = {
      id: newId(),
      documentId,
      targetType,
      targetId,
      createdAt: new Date().toISOString(),
    };
    this.repo.insertDocumentLink(link);
    return { link, created: true };
  }

  deleteDocumentLink(documentId: string, linkId: string): void {
    this.requireDocument(documentId);
    const link = this.repo.getDocumentLink(linkId);
    if (!link || link.documentId !== documentId) {
      throw notFound("Document link not found");
    }
    this.repo.deleteDocumentLink(linkId);
  }

  async scanDocument(documentId: string, body: unknown): Promise<ReviewQueueItem> {
    const document = this.requireDocument(documentId);
    const input = body === undefined || body === null ? {} : requireObject(body);
    const targetAction = optionalReviewAction(input.targetAction);
    const bytes = await this.storage.get(document.storageKey);
    if (!bytes) {
      throw notFound("Document content not found");
    }
    const extracted = await this.ocr.extract({
      bytes,
      mimeType: document.mimeType,
      category: document.category,
      targetAction,
    });
    const item: ReviewQueueItem = {
      id: newId(),
      documentId: document.id,
      providerName: this.ocr.name,
      status: "pending",
      suggestedAction: extracted.suggestedAction,
      rawText: extracted.rawText,
      extractedFields: extracted.fields,
      reviewedFields: null,
      confidence: extracted.confidence,
      appliedRecordType: null,
      appliedRecordId: null,
      createdAt: new Date().toISOString(),
      reviewedAt: null,
    };
    this.repo.insertReviewItem(item);
    return item;
  }

  listReviewQueue(statusRaw?: string): ReviewQueueListItem[] {
    const status = statusRaw ?? "pending";
    if (status !== "all" && status !== "pending" && status !== "confirmed" && status !== "rejected") {
      throw badRequest("status must be one of: pending, confirmed, rejected, all");
    }
    const items = status === "all" ? this.repo.listReviewItems() : this.repo.listReviewItems(status);
    return items.map((item) => this.presentReviewItem(item));
  }

  getReviewItem(id: string): ReviewQueueListItem {
    const item = this.repo.getReviewItem(id);
    if (!item) {
      throw notFound("Review queue item not found");
    }
    return this.presentReviewItem(item);
  }

  confirmReviewItem(id: string, body: unknown): { item: ReviewQueueListItem; appliedRecord: Payment | Expense | Lease } {
    const input = requireObject(body);
    const action = requireReviewAction(input.action);
    const fields = requireObject(input.fields, "fields must be a JSON object");
    return withTransaction(this.db, () => {
      const current = this.repo.getReviewItem(id);
      if (!current) {
        throw notFound("Review queue item not found");
      }
      if (current.status !== "pending") {
        throw conflict("Review queue item is already resolved");
      }
      const applied = this.applyReviewAction(action, fields);
      this.ensureDocumentLink(current.documentId, applied.recordType, applied.record.id);
      const reviewedAt = new Date().toISOString();
      const updated = this.repo.confirmReviewItem(id, fields, applied.recordType, applied.record.id, reviewedAt);
      if (!updated) {
        throw conflict("Review queue item is already resolved");
      }
      return { item: this.presentReviewItem(this.repo.getReviewItem(id)!), appliedRecord: applied.record };
    });
  }

  rejectReviewItem(id: string): ReviewQueueListItem {
    const current = this.repo.getReviewItem(id);
    if (!current) {
      throw notFound("Review queue item not found");
    }
    if (current.status !== "pending") {
      throw conflict("Review queue item is already resolved");
    }
    const updated = this.repo.rejectReviewItem(id, new Date().toISOString());
    if (!updated) {
      throw conflict("Review queue item is already resolved");
    }
    return this.presentReviewItem(this.repo.getReviewItem(id)!);
  }

  private applyReviewAction(
    action: ReviewAction,
    fields: Record<string, unknown>,
  ): { recordType: "payment" | "expense" | "lease"; record: Payment | Expense | Lease } {
    if (action === "post_payment") {
      return { recordType: "payment", record: this.applyPostedPayment(fields) };
    }
    if (action === "create_expense") {
      return { recordType: "expense", record: this.applyCreatedExpense(fields) };
    }
    return { recordType: "lease", record: this.applyLeaseCoiUpdate(fields) };
  }

  private applyPostedPayment(fields: Record<string, unknown>): Payment {
    const leaseId = requireString(fields.leaseId, "leaseId");
    const lease = this.repo.getLease(leaseId);
    if (!lease) {
      throw notFound("Lease not found");
    }
    const amountCents = requireNonNegativeCents(fields.amountCents, "amountCents");
    const currency = requireCurrency(fields.currency, lease.currency);
    const receivedDate = requireDate(fields.receivedDate, "receivedDate");
    const method = optionalEnum(fields.method, "method", PAYMENT_METHODS, "cheque");
    const reference = optionalString(fields.reference, "reference");
    if (fields.payer !== undefined && fields.payer !== null && typeof fields.payer !== "string") {
      throw badRequest("payer must be a string");
    }
    if (fields.paymentId !== undefined && fields.paymentId !== null && fields.paymentId !== "") {
      const paymentId = requireString(fields.paymentId, "paymentId");
      const current = this.repo.getPayment(paymentId);
      if (!current) {
        throw notFound("Payment not found");
      }
      if (current.leaseId !== leaseId) {
        throw badRequest("paymentId must refer to a payment of the selected lease");
      }
      const status = amountCents >= current.expectedAmountCents ? "paid" : "partial";
      const payment: Payment = {
        ...current,
        receivedAmountCents: amountCents,
        receivedDate,
        method,
        reference,
        status,
        currency,
      };
      this.repo.updatePayment(payment);
      return payment;
    }
    const dueDate = fields.dueDate === undefined || fields.dueDate === null || fields.dueDate === "" ? receivedDate : requireDate(fields.dueDate, "dueDate");
    const payment: Payment = {
      id: newId(),
      leaseId,
      expectedAmountCents: amountCents,
      receivedAmountCents: amountCents,
      currency,
      dueDate,
      receivedDate,
      method,
      status: "paid",
      reference,
    };
    this.repo.insertPayment(payment);
    return payment;
  }

  private applyCreatedExpense(fields: Record<string, unknown>): Expense {
    if (fields.taxCents !== undefined && fields.taxCents !== null) {
      requireNonNegativeCents(fields.taxCents, "taxCents");
    }
    if (fields.amountCents !== undefined) {
      requireNonNegativeCents(fields.amountCents, "amountCents");
    }
    return this.createExpense({
      scopeType: fields.scopeType,
      scopeId: fields.scopeId,
      category: fields.category,
      classification: fields.classification,
      frequency: fields.frequency,
      amountCents: fields.amountCents,
      currency: fields.currency,
      incurredDate: fields.incurredDate,
      vendorName: fields.vendorName,
      vendorContact: fields.vendorContact,
      allocations: fields.allocations,
    });
  }

  private applyLeaseCoiUpdate(fields: Record<string, unknown>): Lease {
    const leaseId = requireString(fields.leaseId, "leaseId");
    const current = this.getLease(leaseId);
    const leasePatch: Record<string, unknown> = {};
    if (fields.startDate !== undefined) {
      leasePatch.startDate = fields.startDate;
    }
    if (fields.endDate !== undefined) {
      leasePatch.endDate = fields.endDate;
    }
    if (fields.renewalNoticeDays !== undefined) {
      leasePatch.renewalNoticeDays = fields.renewalNoticeDays;
    }
    if (fields.terminationNoticeDays !== undefined) {
      leasePatch.terminationNoticeDays = fields.terminationNoticeDays;
    }
    if (fields.monthlyRentCents !== undefined) {
      leasePatch.monthlyRentCents = requireNonNegativeCents(fields.monthlyRentCents, "monthlyRentCents");
    }
    const hasLeasePatch = Object.keys(leasePatch).length > 0;
    const hasCoi = fields.coi !== undefined && fields.coi !== null;
    if (!hasLeasePatch && !hasCoi) {
      throw badRequest("At least one lease or COI change is required");
    }
    if (hasLeasePatch) {
      this.patchLease(leaseId, leasePatch);
    }
    if (hasCoi) {
      const coiInput = requireObject(fields.coi, "coi must be a JSON object");
      const coi: LeaseCoi = {
        insurer: requireString(coiInput.insurer, "coi.insurer"),
        policyRef: optionalString(coiInput.policyRef, "coi.policyRef"),
        expiryDate: requireDate(coiInput.expiryDate, "coi.expiryDate"),
      };
      if (coiInput.coiId !== undefined && coiInput.coiId !== null && coiInput.coiId !== "") {
        const coiId = requireString(coiInput.coiId, "coi.coiId");
        const existing = this.repo.getLeaseCoi(coiId);
        if (!existing || existing.leaseId !== leaseId) {
          throw notFound("COI not found");
        }
        this.repo.updateLeaseCoi(coiId, coi);
      } else {
        this.repo.insertLeaseCoi(newId(), leaseId, coi);
      }
    }
    return this.getLease(current.id);
  }

  private ensureDocumentLink(documentId: string, targetType: DocumentTargetType, targetId: string): void {
    if (this.repo.findDocumentLink(documentId, targetType, targetId)) {
      return;
    }
    this.repo.insertDocumentLink({
      id: newId(),
      documentId,
      targetType,
      targetId,
      createdAt: new Date().toISOString(),
    });
  }

  private presentDocument(document: StoredDocument): DocumentRecord {
    return {
      id: document.id,
      title: document.title,
      originalFilename: document.originalFilename,
      mimeType: document.mimeType,
      sizeBytes: document.sizeBytes,
      category: document.category,
      notes: document.notes,
      createdAt: document.createdAt,
      attachments: this.repo.listDocumentLinks(document.id),
    };
  }

  private presentReviewItem(item: ReviewQueueItem): ReviewQueueListItem {
    const document = this.requireDocument(item.documentId);
    return {
      ...item,
      document: {
        id: document.id,
        title: document.title,
        originalFilename: document.originalFilename,
        mimeType: document.mimeType,
        category: document.category,
      },
    };
  }

  private requireDocument(id: string): StoredDocument {
    const document = this.repo.getDocument(id);
    if (!document) {
      throw notFound("Document not found");
    }
    return document;
  }

  private requireTarget(targetType: DocumentTargetType, targetId: string): void {
    if (targetType === "entity" && !this.repo.getEntity(targetId)) {
      throw notFound("Entity not found");
    }
    if (targetType === "property" && !this.repo.getProperty(targetId)) {
      throw notFound("Property not found");
    }
    if (targetType === "space" && !this.repo.getSpace(targetId)) {
      throw notFound("Space not found");
    }
    if (targetType === "lease" && !this.repo.getLease(targetId)) {
      throw notFound("Lease not found");
    }
    if (targetType === "payment" && !this.repo.getPayment(targetId)) {
      throw notFound("Payment not found");
    }
    if (targetType === "expense" && !this.repo.getExpense(targetId)) {
      throw notFound("Expense not found");
    }
  }
}

function parseAttachmentInputs(value: unknown): Array<{ targetType: DocumentTargetType; targetId: string }> {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw badRequest("attachments must be an array");
  }
  return value.map((item, index) => {
    const row = requireObject(item, `attachments[${index}] must be an object`);
    return {
      targetType: requireTargetType(row.targetType),
      targetId: requireString(row.targetId, `attachments[${index}].targetId`),
    };
  });
}

function presentProperty(property: Property): Property {
  return { ...property, ...derivedArea(property.areaSqMeters) };
}

function presentSpace(space: Space): Space {
  return { ...space, ...derivedArea(space.areaSqMeters) };
}

function derivedArea(areaSqMeters: number | null): { areaSqMeters: number | null; areaSqFt: number | null; areaAcres: number | null } {
  if (areaSqMeters === null) {
    return { areaSqMeters: null, areaSqFt: null, areaAcres: null };
  }
  const area = areaFromSqMeters(areaSqMeters);
  return { areaSqMeters, areaSqFt: area.areaSqFt, areaAcres: area.areaAcres };
}

function legacyAreaFields(geometry: unknown | null): { areaSqMeters: number | null; areaSqFt: number | null; areaAcres: number | null } {
  const area = tryComputeArea(geometry);
  if (!area) {
    return { areaSqMeters: null, areaSqFt: null, areaAcres: null };
  }
  return { areaSqMeters: area.areaSqMeters, areaSqFt: area.areaSqFt, areaAcres: area.areaAcres };
}

function areaOrNull(areaSqMeters: number | null): AreaResult | null {
  return areaSqMeters === null ? null : areaFromSqMeters(areaSqMeters);
}

function optionalCoordinate(value: unknown, field: string, min: number, max: number): number | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    throw badRequest(`${field} must be a number between ${min} and ${max}`);
  }
  return value;
}

function optionalEnv(value: string | undefined): string | null {
  if (!value || value.trim() === "") {
    return null;
  }
  return value.trim();
}

function spaceMapMetadata(
  space: Space,
  property: Property,
  leases: ReturnType<Repository["allLeases"]>,
  tenants: Map<string, { id: string; name: string }>,
) {
  const related = leases.filter((lease) => lease.spaceIds.includes(space.id));
  const agreements = related.map((lease) => ({
    id: lease.id,
    tenantId: lease.tenantId,
    tenantName: tenants.get(lease.tenantId)?.name ?? "Unknown tenant",
    status: lease.status,
    startDate: lease.startDate,
    endDate: lease.endDate,
  }));
  const occupancyStatus = space.status === "retired" ? "retired" : related.some((lease) => lease.status === "active") ? "occupied" : "vacant";
  const area = isMappedGeometry(space.geometryGeoJson)
    ? tryComputeArea(space.geometryGeoJson) ?? areaOrNull(space.areaSqMeters)
    : null;
  return {
    featureType: "space" as const,
    id: space.id,
    propertyId: space.propertyId,
    entityId: property.entityId,
    name: space.name,
    spaceType: space.spaceType,
    status: space.status,
    occupancyStatus,
    statusLabel: occupancyStatus.toUpperCase(),
    areaSqMeters: area?.areaSqMeters ?? null,
    areaSqFt: area?.areaSqFt ?? null,
    areaAcres: area?.areaAcres ?? null,
    description: space.description,
    agreements,
    effectiveFrom: space.effectiveFrom,
    effectiveTo: space.effectiveTo,
  };
}

function parseContacts(value: unknown): TenantContact[] {
  if (!Array.isArray(value)) {
    throw badRequest("contacts must be an array");
  }
  return value.map((item, index) => {
    const row = requireObject(item, `contacts[${index}] must be an object`);
    return {
      name: requireString(row.name, `contacts[${index}].name`),
      email: optionalString(row.email, `contacts[${index}].email`),
      phone: optionalString(row.phone, `contacts[${index}].phone`),
      role: optionalString(row.role, `contacts[${index}].role`),
    };
  });
}

function parseGuarantors(value: unknown): TenantGuarantor[] {
  if (!Array.isArray(value)) {
    throw badRequest("guarantors must be an array");
  }
  return value.map((item, index) => {
    const row = requireObject(item, `guarantors[${index}] must be an object`);
    return {
      name: requireString(row.name, `guarantors[${index}].name`),
      email: optionalString(row.email, `guarantors[${index}].email`),
      phone: optionalString(row.phone, `guarantors[${index}].phone`),
    };
  });
}

function parseSpaceIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length < 1) {
    throw badRequest("spaceIds must contain at least one space");
  }
  const ids = value.map((item, index) => requireString(item, `spaceIds[${index}]`));
  return [...new Set(ids)];
}

function parseEscalations(value: unknown): LeaseEscalation[] {
  if (!Array.isArray(value)) {
    throw badRequest("escalations must be an array");
  }
  return value.map((item, index) => {
    const row = requireObject(item, `escalations[${index}] must be an object`);
    return {
      effectiveDate: requireDate(row.effectiveDate, `escalations[${index}].effectiveDate`),
      monthlyRentCents: requireCents(row.monthlyRentCents, `escalations[${index}].monthlyRentCents`),
    };
  });
}

function parseCois(value: unknown): LeaseCoi[] {
  if (!Array.isArray(value)) {
    throw badRequest("cois must be an array");
  }
  return value.map((item, index) => {
    const row = requireObject(item, `cois[${index}] must be an object`);
    return {
      insurer: requireString(row.insurer, `cois[${index}].insurer`),
      policyRef: optionalString(row.policyRef, `cois[${index}].policyRef`),
      expiryDate: requireDate(row.expiryDate, `cois[${index}].expiryDate`),
    };
  });
}

function parseAllocations(value: unknown, repo: Repository): ExpenseAllocation[] {
  if (!Array.isArray(value)) {
    throw badRequest("allocations must be an array");
  }
  const allocations = value.map((item, index) => {
    const row = requireObject(item, `allocations[${index}] must be an object`);
    const spaceId = requireString(row.spaceId, `allocations[${index}].spaceId`);
    if (!repo.getSpace(spaceId)) {
      throw badRequest("allocation spaceId must refer to an existing space");
    }
    return {
      spaceId,
      percentageBps: requireBps(row.percentageBps, `allocations[${index}].percentageBps`),
    };
  });
  const sum = allocations.reduce((total, row) => total + row.percentageBps, 0);
  if (sum > 10000) {
    throw badRequest("allocation percentages must sum to 10000 basis points or less");
  }
  return allocations;
}
