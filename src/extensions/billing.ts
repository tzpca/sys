/** Phase 5 extension slot: billing and payments. Tracking remains separate from collection. */
export interface BillingExtension {
  readonly phase: 5;
  createInvoice(input: unknown): Promise<unknown>;
}

export const billingExtension: BillingExtension | null = null;
