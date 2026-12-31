export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function ReviewLines({ lines }: { lines?: Array<{ accountCode?: string; accountId?: string; debitCents: number; creditCents: number }> }) {
  return (
    <ul>{lines?.map((line, index) => (
      <li key={index}>{line.accountCode ?? line.accountId}: debit {line.debitCents} / credit {line.creditCents}</li>
    ))}</ul>
  );
}
