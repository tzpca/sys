import { parseMoneyToCents } from "../format";

export function MoneyField({
  label,
  currency = "CAD",
  value,
  onChange,
  required,
}: {
  label: string;
  currency?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const parsed = value.trim() ? parseMoneyToCents(value) : required ? { error: "Enter an amount." } : null;
  const error = parsed && "error" in parsed ? parsed.error : null;
  return (
    <label>
      {label} ({currency})
      <input value={value} onChange={(event) => onChange(event.target.value)} inputMode="decimal" />
      {error && value.trim() ? <span className="muted" role="alert">{error}</span> : null}
    </label>
  );
}

export function moneyCentsOrThrow(value: string, required = true): number | undefined {
  if (!value.trim()) {
    if (required) {
      throw new Error("Enter an amount.");
    }
    return undefined;
  }
  const parsed = parseMoneyToCents(value);
  if ("error" in parsed) {
    throw new Error(parsed.error);
  }
  return parsed.cents;
}
