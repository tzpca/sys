/** Phase 5 extension slot: tax engine. */
export interface TaxExtension {
  readonly phase: 5;
  compute(input: unknown): Promise<unknown>;
}

export const taxExtension: TaxExtension | null = null;
