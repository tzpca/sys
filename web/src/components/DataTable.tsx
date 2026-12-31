import type { ReactNode } from "react";

const NUMERIC_KEYS = new Set([
  "amount", "rent", "debit", "credit", "balance", "area", "outstanding", "held",
  "charged", "paid", "overdue", "deposit", "current", "d30", "d60", "d90", "d90p",
]);

export function DataTable({
  columns,
  rows,
}: {
  columns: Array<{ key: string; label: string }>;
  rows: Array<Record<string, ReactNode>>;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={[NUMERIC_KEYS.has(column.key) ? "num" : "", `col-${column.key}`].filter(Boolean).join(" ")}>{column.label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td key={column.key} className={[NUMERIC_KEYS.has(column.key) ? "num" : "", `col-${column.key}`].filter(Boolean).join(" ")}>{row[column.key]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
