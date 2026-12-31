export interface ApprovalLinkInput {
  targetType: string;
  targetId: string;
  label?: string;
  explanation?: string;
}

export interface ApprovalLink {
  targetType: string;
  targetId: string;
}

export interface OpenCharge {
  id: string;
  openCents: number;
}

export interface PaymentAllocation {
  chargeId: string;
  amountCents: number;
}

export function sanitizeApprovalLinks(links: ApprovalLinkInput[] | undefined | null): ApprovalLink[] {
  return (links ?? [])
    .filter((link) => Boolean(link?.targetType) && Boolean(link?.targetId))
    .map((link) => ({ targetType: link.targetType, targetId: link.targetId }));
}

export function fifoAllocations(charges: OpenCharge[], amountCents: number): PaymentAllocation[] {
  let remaining = Number.isFinite(amountCents) ? Math.max(0, Math.trunc(amountCents)) : 0;
  const allocations: PaymentAllocation[] = [];
  for (const charge of charges) {
    if (remaining <= 0) break;
    const open = Math.max(0, Math.trunc(Number(charge.openCents) || 0));
    const take = Math.min(open, remaining);
    if (take > 0) {
      allocations.push({ chargeId: charge.id, amountCents: take });
      remaining -= take;
    }
  }
  return allocations;
}

export function allocationsFromInputs(
  charges: Array<{ id: string }>,
  amounts: Record<string, string>,
): PaymentAllocation[] {
  return charges
    .map((charge) => ({ chargeId: charge.id, amountCents: Number(amounts[charge.id] ?? 0) }))
    .filter((item) => Number.isFinite(item.amountCents) && item.amountCents > 0);
}

export function vaultListSearchParams(input: {
  section?: string | null;
  q?: string | null;
  status?: string | null;
  category?: string | null;
  selected?: string | null;
}): URLSearchParams {
  const params = new URLSearchParams();
  if (input.section) params.set("section", input.section);
  if (input.q) params.set("q", input.q);
  if (input.status) params.set("status", input.status);
  if (input.category) params.set("category", input.category);
  if (input.selected) params.set("selected", input.selected);
  return params;
}

export function readVaultListSearch(params: URLSearchParams): {
  section: string | null;
  q: string;
  status: string | null;
  category: string | null;
  selected: string | null;
  doc: string | null;
} {
  return {
    section: params.get("section"),
    q: params.get("q") ?? "",
    status: params.get("status"),
    category: params.get("category"),
    selected: params.get("selected") ?? params.get("doc"),
    doc: params.get("doc"),
  };
}

export interface DuplicateFileHit {
  kind?: string;
  title?: string;
  vaultDocumentId?: string | null;
  triageItemId?: string | null;
}

export function existingFileHref(duplicates: DuplicateFileHit[] | undefined | null): string | null {
  const filed = (duplicates ?? []).find((hit) => hit.vaultDocumentId);
  if (filed?.vaultDocumentId) return `/vault/documents/${filed.vaultDocumentId}`;
  const triage = (duplicates ?? []).find((hit) => hit.triageItemId);
  if (triage?.triageItemId) return `/vault/triage/${triage.triageItemId}`;
  return null;
}

export function existingVaultListHref(duplicates: DuplicateFileHit[] | undefined | null): string | null {
  const filed = (duplicates ?? []).find((hit) => hit.vaultDocumentId);
  if (filed?.vaultDocumentId) return `/vault?section=vault&doc=${encodeURIComponent(filed.vaultDocumentId)}`;
  return existingFileHref(duplicates);
}
