import { forbidden } from "../../errors.js";
import type { AuthUser } from "../auth/types.js";
import { FINANCIAL_CATEGORIES, sensitivityFor } from "./config.js";

export function canViewVault(role: AuthUser["role"]): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper" || role === "viewer";
}

export function canViewTriage(role: AuthUser["role"]): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper";
}

export function canMutateTriage(role: AuthUser["role"]): boolean {
  return canViewTriage(role);
}

export function canMutateVault(role: AuthUser["role"]): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper";
}

export function requireVaultView(actor: AuthUser): void {
  if (!canViewVault(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function requireTriageAccess(actor: AuthUser): void {
  if (!canViewTriage(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function requireTriageWrite(actor: AuthUser): void {
  if (!canMutateTriage(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function requireVaultWrite(actor: AuthUser): void {
  if (!canMutateVault(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function categoryVisibleTo(
  actor: AuthUser,
  category: string | null | undefined,
  uploadedBy: string | null | undefined,
): boolean {
  if (actor.role === "accountant_bookkeeper") {
    if (!category) {
      return uploadedBy === actor.id;
    }
    return FINANCIAL_CATEGORIES.has(category as never) || sensitivityFor(category) === "financial";
  }
  return true;
}

export function assertCategoryManageable(
  actor: AuthUser,
  category: string | null | undefined,
  uploadedBy?: string | null,
): void {
  if (actor.role === "accountant_bookkeeper") {
    if (!categoryVisibleTo(actor, category, uploadedBy ?? actor.id)) {
      throw forbidden("Accountants can manage financial documents only");
    }
  }
}

export function canUploadDocuments(role: AuthUser["role"]): boolean {
  return canMutateTriage(role);
}

export function canMutateOperations(role: AuthUser["role"]): boolean {
  return role === "owner_admin" || role === "operator_manager";
}

export function canViewOperations(role: AuthUser["role"]): boolean {
  return canViewVault(role);
}

export function canRecordWorkOrderExpense(role: AuthUser["role"]): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper";
}
