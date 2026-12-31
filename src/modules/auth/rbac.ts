import { forbidden } from "../../errors.js";

export const CORE_ROLES = [
  "owner_admin",
  "operator_manager",
  "accountant_bookkeeper",
  "viewer",
] as const;

export const RESERVED_ROLES = ["partner_portal", "occupant_portal"] as const;

export const ALL_ROLES = [...CORE_ROLES, ...RESERVED_ROLES] as const;

export type Role = (typeof ALL_ROLES)[number];

export type Capability =
  | "view"
  | "mutate_assets"
  | "mutate_agreements"
  | "manage_admin"
  | "inspect_audit";

const MATRIX: Record<Capability, Role[]> = {
  view: ["owner_admin", "operator_manager", "accountant_bookkeeper", "viewer"],
  mutate_assets: ["owner_admin", "operator_manager"],
  mutate_agreements: ["owner_admin", "operator_manager"],
  manage_admin: ["owner_admin"],
  inspect_audit: ["owner_admin", "operator_manager", "accountant_bookkeeper"],
};

export function isRole(value: string): value is Role {
  return (ALL_ROLES as readonly string[]).includes(value);
}

export function isUnrestricted(role: Role): boolean {
  return role === "owner_admin" || role === "accountant_bookkeeper";
}

export function isScopedRole(role: Role): boolean {
  return role === "operator_manager" || role === "viewer";
}

export function hasCapability(role: Role, capability: Capability): boolean {
  return MATRIX[capability].includes(role);
}

export function requireCapability(role: Role, capability: Capability): void {
  if (!hasCapability(role, capability)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function canSeeAdminNav(role: Role): boolean {
  return hasCapability(role, "inspect_audit") || hasCapability(role, "manage_admin");
}

export function permittedActions(role: Role): string[] {
  const actions: string[] = [];
  if (hasCapability(role, "mutate_assets")) {
    actions.push("New Asset", "New Space", "New Party", "Split space", "Merge spaces");
  }
  if (hasCapability(role, "mutate_agreements")) {
    actions.push("New Agreement");
  }
  if (hasCapability(role, "manage_admin")) {
    actions.push("New Holding Entity");
  }
  if (role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper") {
    actions.push("Log Payment", "Post Charge", "Record Expense");
  }
  if (role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper") {
    actions.push("Upload document");
  }
  if (role === "owner_admin" || role === "operator_manager") {
    actions.push("Create work order", "Schedule inspection", "Add insurance certificate");
  }
  return actions;
}
