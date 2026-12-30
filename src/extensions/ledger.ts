/** Phase 2 extension slot: double-entry journal ledger, payments, and expenses. */
export interface LedgerExtension {
  readonly phase: 2;
  postJournalEntry(input: unknown): Promise<unknown>;
}

export const ledgerExtension: LedgerExtension | null = null;
