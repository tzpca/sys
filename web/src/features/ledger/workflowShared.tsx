import { formatMoney, localToday } from "../../format";

export function today(): string {
  return localToday();
}

export function ReviewLines({ lines, currency = "CAD" }: { lines?: Array<{ accountCode?: string; accountId?: string; debitCents: number; creditCents: number }>; currency?: string }) {
  return (
    <ul>{lines?.map((line, index) => (
      <li key={index}>{line.accountCode ?? "Account"}: debit {formatMoney(line.debitCents, currency)} / credit {formatMoney(line.creditCents, currency)}</li>
    ))}</ul>
  );
}
