export function canViewLedger(role: string): boolean {
  return ["owner_admin", "operator_manager", "accountant_bookkeeper", "viewer"].includes(role);
}

export function canPostCharges(role: string): boolean {
  return ["owner_admin", "operator_manager", "accountant_bookkeeper"].includes(role);
}

export function canLogPayments(role: string): boolean {
  return canPostCharges(role);
}

export function canRecordExpenses(role: string): boolean {
  return canPostCharges(role);
}

export function canManageDeposits(role: string): boolean {
  return canPostCharges(role);
}

export function canFullPost(role: string): boolean {
  return role === "owner_admin" || role === "accountant_bookkeeper";
}

export function canReconcile(role: string): boolean {
  return canFullPost(role);
}

export function canClosePeriod(role: string): boolean {
  return canFullPost(role);
}

export function canReopen(role: string): boolean {
  return role === "owner_admin";
}

export function canSetupLedger(role: string): boolean {
  return canFullPost(role);
}

export function canRefundCredits(role: string): boolean {
  return canFullPost(role);
}

export function canManageCoa(role: string): boolean {
  return canFullPost(role);
}
