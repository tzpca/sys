const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatMoney(cents: number | null | undefined, currency = "CAD"): string {
  if (cents === null || cents === undefined || Number.isNaN(cents)) {
    return "—";
  }
  const code = currency || "CAD";
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, "0");
  const grouped = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 }).format(major);
  return `${negative ? "-" : ""}${code} ${grouped}.${minor}`;
}

export function parseMoneyToCents(input: string): { cents: number } | { error: string } {
  const raw = input.trim();
  if (!raw) {
    return { error: "Enter an amount." };
  }
  const match = raw.match(/^(-)?(?:([A-Za-z]{3})\s+)?(-)?(?:(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{0,2}))?)$/);
  if (!match) {
    if (/\.\d{3,}/.test(raw)) {
      return { error: "Use at most two decimal places." };
    }
    return { error: "Enter a valid currency amount." };
  }
  const negative = Boolean(match[1] || match[3]);
  const whole = (match[4] ?? "0").replaceAll(",", "");
  const fraction = (match[5] ?? "").padEnd(2, "0");
  if (!/^\d+$/.test(whole) || !/^\d{2}$/.test(fraction)) {
    return { error: "Enter a valid currency amount." };
  }
  const cents = Number(whole) * 100 + Number(fraction);
  if (!Number.isSafeInteger(cents)) {
    return { error: "Amount is too large." };
  }
  return { cents: negative ? -cents : cents };
}

export function inputToCents(value: string): number {
  const parsed = parseMoneyToCents(value);
  if ("error" in parsed) {
    throw new Error(parsed.error);
  }
  return parsed.cents;
}

export function tryParseCents(value: string, fallback = 0): number {
  if (!value.trim()) {
    return fallback;
  }
  const parsed = parseMoneyToCents(value);
  return "cents" in parsed ? parsed.cents : fallback;
}

export function moneyInputError(value: string, required = true): string | null {
  if (!value.trim()) {
    return required ? "Enter an amount." : null;
  }
  const parsed = parseMoneyToCents(value);
  return "error" in parsed ? parsed.error : null;
}

export function requireMoneyCents(value: string, required = true): number {
  const error = moneyInputError(value, required);
  if (error) {
    throw new Error(error);
  }
  if (!value.trim()) {
    return 0;
  }
  return inputToCents(value);
}

export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) {
    return "";
  }
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  return `${negative ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function humanize(value: string): string {
  if (!value) {
    return "";
  }
  const spaced = value
    .replaceAll(/[_-]+/g, " ")
    .replaceAll(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const LABELS: Record<string, string> = {
  owner_admin: "Owner / Admin",
  operator_manager: "Operator / Manager",
  accountant_bookkeeper: "Accountant / Bookkeeper",
  viewer: "Viewer",
  partner_portal: "Partner portal",
  occupant_portal: "Occupant portal",
  owner_partner: "Owner / partner",
  occupant: "Occupant",
  guarantor: "Guarantor",
  co_tenant: "Co-tenant",
  landlord_rep: "Landlord representative",
  vendor: "Vendor",
  residential: "Residential",
  commercial: "Commercial",
  industrial: "Industrial",
  land: "Land",
  parking: "Parking",
  storage: "Storage",
  mixed: "Mixed",
  person: "Person",
  organization: "Organization",
  partially_paid: "Partially paid",
  paid: "Paid",
  unpaid: "Unpaid",
  open: "Open",
  informational: "Informational",
  reversed: "Reversed",
  unmatched: "Unmatched",
  matched: "Matched",
  completed: "Completed",
  in_progress: "In progress",
  on_hold: "On hold",
  cancelled: "Cancelled",
  scheduled: "Scheduled",
  active: "Active",
  retired: "Retired",
  draft: "Draft",
  terminated: "Terminated",
  ended: "Ended",
  archived: "Archived",
  paused: "Paused",
  superseded: "Superseded",
  occupied: "Occupied",
  partially_occupied: "Partially occupied",
  vacant: "Vacant",
  notice: "Notice given",
  awaiting_review: "Ready for review",
  approved: "Approved",
  rejected: "Rejected",
  extracted: "Ready for review",
  queued: "Extracting text",
  processing: "Extracting text",
  failed: "Needs manual entry",
  manual: "Needs manual entry",
  vendor_invoice: "Vendor invoice",
  bank_statement: "Bank statement",
  cheque: "Cheque",
  receipt: "Receipt",
  lease: "Lease",
  coi: "Insurance certificate",
  inspection_maintenance: "Inspection / maintenance",
  correspondence: "Correspondence",
  other: "Other",
  holding_entity: "Holding Entity",
  asset: "Property",
  space: "Space",
  party: "Party",
  agreement: "Agreement",
  journal_entry: "Journal entry",
  expense: "Expense",
  payment: "Payment",
  work_order: "Work order",
  inspection: "Inspection",
  critical_date: "Critical date",
  vault_document: "Document",
  move_in: "Move-in inspection",
  move_out: "Move-out inspection",
  coi_expiry: "Insurance expiry",
  lease_end: "Lease end",
  maintenance: "Maintenance",
  fixed_percent: "Fixed percentage",
  fixed_amount: "Fixed amount",
  cpi: "CPI",
  none: "None",
  amendment: "Amendment",
  escalation: "Escalation",
  renewal: "Renewal",
  initial: "Initial",
  e_transfer: "E-transfer",
  cash: "Cash",
  bank_transfer: "Bank transfer",
  card: "Card",
  rent: "Rent",
  late_fee: "Late fee",
  deposit_due: "Deposit due",
  repair: "Repair",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
  current: "Current",
  expired: "Expired",
  expiring: "Expiring",
  inactive: "Inactive",
};

export function labelFor(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }
  return LABELS[value] ?? humanize(value);
}

export function roleLabel(role: string): string {
  return labelFor(role);
}

export function formatArea(areaSqFt: number | null | undefined, recorded = true): string {
  if (areaSqFt === null || areaSqFt === undefined) {
    return recorded ? "—" : "Area not recorded";
  }
  return `${new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 }).format(areaSqFt)} sq ft`;
}

export function formatFrequency(frequency: string, interval: number): string {
  const unit =
    frequency === "daily" ? "day" :
    frequency === "weekly" ? "week" :
    frequency === "monthly" ? "month" :
    frequency === "yearly" ? "year" :
    humanize(frequency).toLowerCase();
  if (interval === 1) {
    return `Every ${unit}`;
  }
  return `Every ${interval} ${unit}s`;
}

export function formatClauses(value: unknown): Array<{ label: string; value: string }> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return [];
  }
  return Object.entries(value as Record<string, unknown>).map(([key, entry]) => {
    const label = key === "cam" ? "Common area maintenance (CAM)" : humanize(key);
    if (typeof entry === "boolean") {
      return { label, value: entry ? "Yes" : "No" };
    }
    if (typeof entry === "number" && /cents$/i.test(key)) {
      return { label: humanize(key.replace(/Cents$/i, "")), value: formatMoney(entry) };
    }
    return { label, value: String(entry) };
  });
}

export function formatEscalation(type: string | null | undefined, value: unknown): string {
  if (!type || type === "none") {
    return "None";
  }
  const label = labelFor(type);
  if (value && typeof value === "object" && "percentBps" in (value as Record<string, unknown>)) {
    const bps = Number((value as { percentBps: number }).percentBps);
    return `${label}: ${(bps / 100).toFixed(2)}% per escalation`;
  }
  if (value && typeof value === "object" && "amountCents" in (value as Record<string, unknown>)) {
    return `${label}: ${formatMoney(Number((value as { amountCents: number }).amountCents))}`;
  }
  return label;
}

export function formatDate(value: string | null | undefined): string {
  if (!value) {
    return "—";
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) {
    return value;
  }
  const month = MONTHS[Number(match[2]) - 1] ?? match[2];
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

export function formatTimestamp(value: string | null | undefined, timeZone?: string): string {
  if (!value) {
    return "—";
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("month")} ${get("day")}, ${get("year")}, ${get("hour")}:${get("minute")} ${get("dayPeriod")} ${get("timeZoneName")}`;
}

export function localToday(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function reportMetricLabel(key: string): string {
  const map: Record<string, string> = {
    incomeCents: "Income",
    expenseCents: "Expenses",
    netCents: "Net income",
    operatingIncomeCents: "Income",
    operatingExpenseCents: "Expenses",
    noiCents: "Net operating income",
    inflowCents: "Cash inflow",
    outflowCents: "Cash outflow",
    netCashFlowCents: "Net cash flow",
    netChangeCents: "Net cash flow",
    debitCents: "Debits",
    creditCents: "Credits",
    balanceCents: "Balance",
    currentCents: "Current",
    days1to30Cents: "1–30 days",
    days31to60Cents: "31–60 days",
    days61to90Cents: "61–90 days",
    days90PlusCents: "Over 90 days",
  };
  return map[key] ?? humanize(key.replace(/Cents$/i, ""));
}

export interface ReportMetricRow {
  key: string;
  label: string;
  cents: number;
}

export function isCashFlowTotals(totals: Record<string, unknown> | null | undefined): boolean {
  return Boolean(totals && typeof totals.categories === "object" && totals.categories !== null);
}

export function cashFlowMetrics(totals: Record<string, unknown>): ReportMetricRow[] {
  const inflow = Number(totals.inflowCents ?? 0);
  const outflow = Number(totals.outflowCents ?? 0);
  const net = Number(totals.netCashFlowCents ?? totals.netChangeCents ?? inflow - outflow);
  return [
    { key: "inflowCents", label: reportMetricLabel("inflowCents"), cents: inflow },
    { key: "outflowCents", label: reportMetricLabel("outflowCents"), cents: outflow },
    { key: "netCashFlowCents", label: reportMetricLabel("netCashFlowCents"), cents: net },
  ];
}

export function reportMetricRows(totals: Record<string, unknown>): ReportMetricRow[] {
  if (isCashFlowTotals(totals)) {
    return cashFlowMetrics(totals);
  }
  return Object.entries(totals)
    .filter(([metric, value]) => typeof value === "number" && metric !== "noiYearToDateCents")
    .map(([metric, value]) => ({
      key: metric,
      label: reportMetricLabel(metric),
      cents: Number(value),
    }));
}

export function rentRollTermParts(
  code: string | null | undefined,
  startDate: string | null | undefined,
  endDate: string | null | undefined,
): { code: string; dates: string } | null {
  if (!code) return null;
  const start = startDate ? formatDate(startDate) : "—";
  const end = endDate ? formatDate(endDate) : "open";
  return { code, dates: `${start} → ${end}` };
}

export function setupLedgerButtonVisible(
  canSetup: boolean,
  books: Record<string, boolean | undefined>,
  entityIds: string[],
  selectedEntityId: string,
): boolean {
  if (!canSetup) return false;
  return entityIds.some((id) => books[id] === false && (!selectedEntityId || id === selectedEntityId));
}

export function markLedgerInitialized(
  books: Record<string, boolean>,
  entityId: string,
): Record<string, boolean> {
  return { ...books, [entityId]: true };
}

export function occupancyLabel(status: string): string {
  return labelFor(status);
}

export function occupancyIcon(status: string): string {
  if (status === "occupied") return "●";
  if (status === "partially_occupied" || status === "notice") return "◐";
  if (status === "retired") return "–";
  return "○";
}

export function inspectionTitle(type: string, date?: string | null): string {
  const title = type === "move_in" ? "Move-in inspection" : type === "move_out" ? "Move-out inspection" : `${humanize(type)} inspection`;
  return date ? `${title} · ${formatDate(date)}` : title;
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
