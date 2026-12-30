/** Phase 5 extension slot: accounting sync. */
export interface AccountingExtension {
  readonly phase: 5;
  sync(input: unknown): Promise<unknown>;
}

export const accountingExtension: AccountingExtension | null = null;
