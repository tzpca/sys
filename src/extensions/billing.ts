/**
 * Phase 5 extension slot: billing and payments.
 * Future adapters must post only through the ledger posting engine and reuse idempotency keys.
 * Automated billing and online collection are not implemented in Phase 2.
 */
export interface BillingExtension {
  readonly phase: 5;
  createInvoice(input: unknown): Promise<unknown>;
}

export const billingExtension: BillingExtension | null = null;
