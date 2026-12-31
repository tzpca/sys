import { forbidden } from "../../errors.js";
import type { AuthUser } from "../auth/types.js";
import { canMutateOperations, canRecordWorkOrderExpense, canViewOperations } from "../vault/rbac.js";

export function requireOperationsView(actor: AuthUser): void {
  if (!canViewOperations(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function requireOperationsWrite(actor: AuthUser): void {
  if (!canMutateOperations(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function requireWorkOrderExpense(actor: AuthUser): void {
  if (!canRecordWorkOrderExpense(actor.role)) {
    throw forbidden("You do not have permission to perform this action");
  }
}
