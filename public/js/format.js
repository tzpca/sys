export function formatMoney(cents, currency = "CAD") {
  const amount = Number.isInteger(cents) ? cents : 0;
  const sign = amount < 0 ? "-" : "";
  const abs = Math.abs(amount);
  const major = Math.floor(abs / 100);
  const minor = String(abs % 100).padStart(2, "0");
  const grouped = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${currency} ${sign}${grouped}.${minor}`;
}

export function formatBps(bps) {
  const value = Number.isInteger(bps) ? bps : 0;
  return `${(value / 100).toFixed(2)}%`;
}

export function parseCentsInput(raw) {
  const text = String(raw ?? "").trim();
  if (!/^-?\d+$/.test(text)) {
    throw new Error("Enter amounts as whole cents, for example 125000.");
  }
  return Number(text);
}

export const SPACE_TYPES = ["residential", "commercial", "industrial", "farmland", "parking"];

export const REMINDER_LABELS = {
  lease_expiration: "Lease expiration",
  renewal_notice: "Renewal notice",
  termination_notice: "Termination notice",
  overdue_rent: "Overdue rent",
  coi_expiry: "COI expiry",
};

export const LEASE_TYPE_LABELS = {
  fixed: "Fixed",
  month_to_month: "Month-to-month",
  holdover: "Holdover",
};

export const PAYMENT_METHOD_LABELS = {
  cheque: "Cheque",
  etransfer: "E-transfer",
  cash: "Cash",
  bank_transfer: "Bank transfer",
  other: "Other",
};

export const PAYMENT_STATUS_LABELS = {
  expected: "Expected",
  partial: "Partial",
  paid: "Paid",
  nsf: "NSF",
  overdue: "Overdue",
};

export const DEPOSIT_STATUS_LABELS = {
  held: "Held",
  returned: "Returned",
  applied: "Applied",
};
