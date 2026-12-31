import { localToday } from "../../format";

export function utcToday(): string {
  return localToday();
}

export function atlasSearch(params: URLSearchParams): string {
  const next = new URLSearchParams(params);
  return next.toString();
}

export const STATUS_LABEL: Record<string, string> = {
  occupied: "Occupied",
  partially_occupied: "Partially occupied",
  vacant: "Vacant",
  notice: "Notice given",
  retired: "Retired",
};

export const STATUS_ICON: Record<string, string> = {
  occupied: "●",
  partially_occupied: "◐",
  vacant: "○",
  notice: "◐",
  retired: "–",
};

export function statusColor(status: string): string {
  if (status === "occupied") return "#0f6b5c";
  if (status === "partially_occupied") return "#3b6ea5";
  if (status === "notice") return "#b8860b";
  if (status === "retired") return "#6b7280";
  return "#3b6ea5";
}
