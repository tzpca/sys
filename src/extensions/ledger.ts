import type { DbAdapter } from "../db/adapter.js";
import type { AuthUser } from "../modules/auth/types.js";
import { postJournalEntry, type PostJournalInput, type PostedEntry } from "../modules/ledger/posting.js";

/** Phase 2 posting-engine interface. Future tax, CAM, sync, and billing adapters post only through this engine. */
export interface LedgerExtension {
  readonly phase: 2;
  postJournalEntry(
    db: DbAdapter,
    actor: AuthUser,
    input: PostJournalInput,
    correlationId: string,
  ): Promise<PostedEntry>;
}

export const ledgerExtension: LedgerExtension = {
  phase: 2,
  postJournalEntry,
};
