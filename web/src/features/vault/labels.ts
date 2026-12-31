export function extractionLabel(state: string): string {
  if (state === "queued" || state === "processing") return "Extracting text";
  if (state === "extracted") return "Ready for review";
  if (state === "failed" || state === "manual") return "Needs manual entry";
  return state;
}

export function reviewLabel(state: string): string {
  if (state === "awaiting_review") return "Ready for review";
  if (state === "approved") return "Approved and filed";
  if (state === "rejected") return "Rejected";
  return state;
}

export function canUpload(role: string): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper";
}

export function canReviewTriage(role: string): boolean {
  return canUpload(role);
}

export function canMutateOps(role: string): boolean {
  return role === "owner_admin" || role === "operator_manager";
}

export function canAckAlerts(role: string): boolean {
  return canMutateOps(role);
}

export function canRecordWorkOrderExpense(role: string): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper";
}
