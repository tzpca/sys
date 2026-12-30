import { badRequest } from "./errors.js";

export const PROPERTY_TYPES = ["residential", "commercial", "industrial", "farmland", "parking"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const SPACE_STATUSES = ["active", "retired"] as const;
export type SpaceStatus = (typeof SPACE_STATUSES)[number];

export const TENANT_TYPES = ["individual", "corporation"] as const;
export type TenantType = (typeof TENANT_TYPES)[number];

export const LEASE_TYPES = ["fixed", "month_to_month", "holdover"] as const;
export type LeaseType = (typeof LEASE_TYPES)[number];

export const LEASE_STATUSES = ["active", "ended"] as const;
export type LeaseStatus = (typeof LEASE_STATUSES)[number];

export const PAYMENT_METHODS = ["cheque", "etransfer", "cash", "bank_transfer", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ["expected", "partial", "paid", "nsf", "overdue"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const DEPOSIT_STATUSES = ["held", "returned", "applied"] as const;
export type DepositStatus = (typeof DEPOSIT_STATUSES)[number];

export const EXPENSE_SCOPES = ["entity", "property", "space"] as const;
export type ExpenseScope = (typeof EXPENSE_SCOPES)[number];

export const EXPENSE_CATEGORIES = ["utilities", "maintenance", "property_tax", "insurance", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CLASSES = ["operating", "capital"] as const;
export type ExpenseClass = (typeof EXPENSE_CLASSES)[number];

export const EXPENSE_FREQUENCIES = ["recurring", "one_off"] as const;
export type ExpenseFrequency = (typeof EXPENSE_FREQUENCIES)[number];

export function requireObject(value: unknown, message = "Request body must be a JSON object"): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw badRequest(message);
  }
  return value as Record<string, unknown>;
}

export function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw badRequest(`${field} is required`);
  }
  return value.trim();
}

export function optionalString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value !== "string") {
    throw badRequest(`${field} must be a string`);
  }
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function optionalText(value: unknown, field: string, fallback = ""): string {
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "string") {
    throw badRequest(`${field} must be a string`);
  }
  return value;
}

export function requireEnum<T extends string>(value: unknown, field: string, allowed: readonly T[]): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw badRequest(`${field} must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

export function optionalEnum<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
  fallback: T,
): T {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return requireEnum(value, field, allowed);
}

export function requireBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") {
    throw badRequest(`${field} must be a boolean`);
  }
  return value;
}

export function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) {
    return fallback;
  }
  return requireBoolean(value, field);
}

export function optionalInt(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === "") {
    return null;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw badRequest(`${field} must be a non-negative integer`);
  }
  return value;
}

export function optionalJsonValue(value: unknown, field: string): unknown | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    throw badRequest(`${field} must be a JSON object, array, or null`);
  }
  return value;
}

export function queryString(value: unknown): string | undefined {
  if (typeof value === "string" && value !== "") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string" && value[0] !== "") {
    return value[0];
  }
  return undefined;
}

export function queryBoolean(value: unknown, fallback: boolean): boolean {
  const raw = queryString(value);
  if (raw === undefined) {
    return fallback;
  }
  if (raw === "true" || raw === "1") {
    return true;
  }
  if (raw === "false" || raw === "0") {
    return false;
  }
  throw badRequest("Boolean query values must be true or false");
}
