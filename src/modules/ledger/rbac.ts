import { forbidden } from "../../errors.js";
import type { Role } from "../auth/rbac.js";

export type LedgerCapability =
  | "ledger_view"
  | "ledger_setup"
  | "post_charges"
  | "log_payments"
  | "refund_credits"
  | "record_expenses"
  | "manage_deposits"
  | "manage_coa"
  | "full_posting"
  | "bank_reconcile"
  | "close_period"
  | "reopen_period";

const MATRIX: Record<LedgerCapability, Role[]> = {
  ledger_view: ["owner_admin", "operator_manager", "accountant_bookkeeper", "viewer"],
  ledger_setup: ["owner_admin", "accountant_bookkeeper"],
  post_charges: ["owner_admin", "operator_manager", "accountant_bookkeeper"],
  log_payments: ["owner_admin", "operator_manager", "accountant_bookkeeper"],
  refund_credits: ["owner_admin", "accountant_bookkeeper"],
  record_expenses: ["owner_admin", "operator_manager", "accountant_bookkeeper"],
  manage_deposits: ["owner_admin", "operator_manager", "accountant_bookkeeper"],
  manage_coa: ["owner_admin", "accountant_bookkeeper"],
  full_posting: ["owner_admin", "accountant_bookkeeper"],
  bank_reconcile: ["owner_admin", "accountant_bookkeeper"],
  close_period: ["owner_admin", "accountant_bookkeeper"],
  reopen_period: ["owner_admin"],
};

export function hasLedgerCapability(role: Role, capability: LedgerCapability): boolean {
  return MATRIX[capability].includes(role);
}

export function requireLedgerCapability(role: Role, capability: LedgerCapability): void {
  if (!hasLedgerCapability(role, capability)) {
    throw forbidden("You do not have permission to perform this action");
  }
}

export function ledgerPermittedActions(role: Role): string[] {
  const actions: string[] = [];
  if (hasLedgerCapability(role, "log_payments")) actions.push("Log Payment");
  if (hasLedgerCapability(role, "post_charges")) actions.push("Post Charge");
  if (hasLedgerCapability(role, "record_expenses")) actions.push("Record Expense");
  return actions;
}
