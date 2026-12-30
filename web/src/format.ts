export function formatMoney(cents: number | null | undefined, currency = "CAD"): string {
  if (cents === null || cents === undefined) {
    return "—";
  }
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${currency} ${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function canMutate(role: string): boolean {
  return role === "owner_admin" || role === "operator_manager";
}

export function canAdmin(role: string): boolean {
  return role === "owner_admin";
}

export function canAudit(role: string): boolean {
  return role === "owner_admin" || role === "operator_manager" || role === "accountant_bookkeeper";
}

export function roleLabel(role: string): string {
  return role.replaceAll("_", " ");
}
