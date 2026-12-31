export const ACCOUNT_TYPES = ["asset", "liability", "equity", "income", "expense"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const CLASSIFICATIONS = [
  "cash",
  "receivable",
  "other_asset",
  "capital",
  "payable",
  "deposit_liability",
  "credit_liability",
  "financing",
  "owner_equity",
  "operating_income",
  "non_operating_income",
  "operating_expense",
  "financing_expense",
] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const CLASSIFICATIONS_BY_TYPE: Record<AccountType, Classification[]> = {
  asset: ["cash", "receivable", "other_asset", "capital"],
  liability: ["payable", "deposit_liability", "credit_liability", "financing"],
  equity: ["owner_equity"],
  income: ["operating_income", "non_operating_income"],
  expense: ["operating_expense", "financing_expense", "capital"],
};

export interface DefaultAccount {
  code: string;
  name: string;
  type: AccountType;
  classification: Classification;
  systemKey: string | null;
}

export const DEFAULT_CHART: DefaultAccount[] = [
  { code: "1000", name: "Operating Bank", type: "asset", classification: "cash", systemKey: "cash_operating" },
  { code: "1010", name: "Petty Cash", type: "asset", classification: "cash", systemKey: null },
  { code: "1100", name: "Accounts Receivable", type: "asset", classification: "receivable", systemKey: "accounts_receivable" },
  { code: "1200", name: "Prepaid Expenses", type: "asset", classification: "other_asset", systemKey: null },
  { code: "1500", name: "Property & Improvements", type: "asset", classification: "capital", systemKey: null },
  { code: "2000", name: "Accounts Payable", type: "liability", classification: "payable", systemKey: "accounts_payable" },
  { code: "2100", name: "Security Deposits Held", type: "liability", classification: "deposit_liability", systemKey: "security_deposits_held" },
  { code: "2200", name: "Unapplied Tenant Credits", type: "liability", classification: "credit_liability", systemKey: "unapplied_credits" },
  { code: "2500", name: "Loans Payable", type: "liability", classification: "financing", systemKey: null },
  { code: "3000", name: "Owner Contributions", type: "equity", classification: "owner_equity", systemKey: null },
  { code: "3100", name: "Owner Draws", type: "equity", classification: "owner_equity", systemKey: null },
  { code: "3900", name: "Opening Balance Equity", type: "equity", classification: "owner_equity", systemKey: "opening_balance_equity" },
  { code: "4000", name: "Rental Income", type: "income", classification: "operating_income", systemKey: "rental_income" },
  { code: "4100", name: "Parking & Storage Income", type: "income", classification: "operating_income", systemKey: null },
  { code: "4200", name: "Other Operating Income", type: "income", classification: "operating_income", systemKey: null },
  { code: "4300", name: "Late Fees & Charges", type: "income", classification: "operating_income", systemKey: null },
  { code: "4900", name: "Interest & Other Non-Operating Income", type: "income", classification: "non_operating_income", systemKey: null },
  { code: "5000", name: "Repairs & Maintenance", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5100", name: "Utilities", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5200", name: "Property Taxes", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5300", name: "Insurance", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5400", name: "Management Fees", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5500", name: "Landscaping & Snow Removal", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5600", name: "Cleaning & Janitorial", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "5900", name: "Other Operating Expenses", type: "expense", classification: "operating_expense", systemKey: null },
  { code: "6000", name: "Loan Interest", type: "expense", classification: "financing_expense", systemKey: null },
  { code: "6100", name: "Capital Improvements", type: "expense", classification: "capital", systemKey: null },
  { code: "7000", name: "Deposit Deductions & Damages Recovered", type: "income", classification: "non_operating_income", systemKey: "deposit_deductions" },
];

export const CHARGE_TYPES = ["rent", "parking", "storage", "late_fee", "other", "deposit_due"] as const;
export type ChargeType = (typeof CHARGE_TYPES)[number];

export const PAYMENT_METHODS = ["cheque", "cash", "e_transfer", "bank_transfer", "card", "other"] as const;

export const SOURCE_TYPES = [
  "opening_balance",
  "charge",
  "payment",
  "credit_allocation",
  "credit_refund",
  "expense",
  "bill_payment",
  "deposit_receipt",
  "deposit_application",
  "deposit_deduction",
  "deposit_refund",
  "manual",
  "reversal",
  "adjustment",
  "bank_created",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export function incomeSystemKeyForCharge(chargeType: ChargeType): string | null {
  if (chargeType === "rent") return "rental_income";
  if (chargeType === "deposit_due") return null;
  return null;
}

export function incomeCodeForCharge(chargeType: ChargeType): string {
  if (chargeType === "rent") return "4000";
  if (chargeType === "parking" || chargeType === "storage") return "4100";
  if (chargeType === "late_fee") return "4300";
  return "4200";
}
