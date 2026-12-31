import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { DbAdapter } from "../../db/adapter.js";
import { badRequest, unauthorized } from "../../errors.js";
import { parsePage } from "../../http.js";
import type { AuthUser } from "../auth/types.js";
import { createAccount, getAccount, listAccounts, patchAccount } from "./accounts.js";
import { createBankAccount, commitImport, getBankAccount, listBankAccounts, listStatementLines, previewImport } from "./banking.js";
import { getBookForActor, listBooks, setupBook } from "./books.js";
import { getCharge, listCharges, postCharge, previewCharge } from "./charges.js";
import { depositSummary, postSettlement, previewSettlement, receiveDeposit } from "./deposits.js";
import { getExpense, listExpenses, payBill, postExpense, previewBillPayment, previewExpense } from "./expenses.js";
import { requireIdempotencyKey, withIdempotency } from "./idempotency.js";
import {
  adjustEntry,
  getEntry,
  listEntries,
  postManual,
  postOpeningBalances,
  previewManual,
  previewOpeningBalances,
  reverseEntry,
} from "./journal.js";
import {
  allocateCredit,
  allocatePayment,
  getPayment,
  listPayments,
  postPayment,
  previewPayment,
  refundCredit,
} from "./payments.js";
import { closeChecklist, closePeriod, createPeriod, listPeriods, reopenPeriod } from "./periods.js";
import {
  completeReconciliation,
  confirmMatch,
  createEntryFromLine,
  createReconciliation,
  getReconciliation,
  listReconciliations,
  listUnmatchedJournalLines,
  reopenReconciliation,
  suggestionsForLine,
  unmatch,
} from "./reconciliation.js";
import { cashFlowReport, generalLedger, noiReport, profitAndLoss, trialBalance } from "./reports.js";
import { agingReport, tenantStatement } from "./statements.js";

function actor(request: { user: AuthUser | null }): AuthUser {
  if (!request.user) throw unauthorized();
  return request.user;
}

function queryString(query: Record<string, unknown>, key: string): string | undefined {
  return typeof query[key] === "string" ? String(query[key]) : undefined;
}

async function financialPost<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  db: DbAdapter,
  route: string,
  run: (tx: DbAdapter, recordId: string) => Promise<T>,
) {
  const key = requireIdempotencyKey(request);
  const result = await withIdempotency(db, actor(request), route, key, request.body ?? {}, async (tx, recordId) => ({
    status: 200,
    body: await run(tx, recordId),
  }));
  return reply.code(result.status).send(result.body);
}

export async function registerLedgerRoutes(app: FastifyInstance, db: DbAdapter): Promise<void> {
  app.get("/api/v1/ledger/books", async (request) => listBooks(db, actor(request), parsePage(request.query as Record<string, unknown>)));
  app.post("/api/v1/ledger/books", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/books", async (tx) =>
      setupBook(tx, actor(request), request.body as { holdingEntityId: string; currency?: string; periodStart: string }, request.correlationId),
    ),
  );

  app.get("/api/v1/ledger/accounts", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listAccounts(db, actor(request), parsePage(query), queryString(query, "holdingEntityId"));
  });
  app.post("/api/v1/ledger/accounts", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/accounts", async (tx) =>
      createAccount(tx, actor(request), request.body as never, request.correlationId),
    ),
  );
  app.get("/api/v1/ledger/accounts/:id", async (request) => getAccount(db, actor(request), (request.params as { id: string }).id));
  app.patch("/api/v1/ledger/accounts/:id", async (request) =>
    patchAccount(db, actor(request), (request.params as { id: string }).id, request.body as never, request.correlationId),
  );

  app.get("/api/v1/ledger/periods", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listPeriods(db, actor(request), parsePage(query), queryString(query, "holdingEntityId"));
  });
  app.post("/api/v1/ledger/periods", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/periods", async (tx) =>
      createPeriod(tx, actor(request), request.body as never, request.correlationId),
    ),
  );
  app.get("/api/v1/ledger/periods/:id/close-checklist", async (request) =>
    closeChecklist(db, actor(request), (request.params as { id: string }).id),
  );
  app.post("/api/v1/ledger/periods/:id/close", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/periods/:id/close", async (tx) =>
      closePeriod(tx, actor(request), (request.params as { id: string }).id, request.correlationId),
    ),
  );
  app.post("/api/v1/ledger/periods/:id/reopen", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/periods/:id/reopen", async (tx) =>
      reopenPeriod(tx, actor(request), (request.params as { id: string }).id, String((request.body as { reason?: string }).reason ?? ""), request.correlationId),
    ),
  );

  app.get("/api/v1/ledger/entries", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listEntries(db, actor(request), parsePage(query), {
      holdingEntityId: queryString(query, "holdingEntityId"),
      portfolioId: queryString(query, "portfolioId"),
      assetId: queryString(query, "assetId"),
      spaceId: queryString(query, "spaceId"),
      partyId: queryString(query, "partyId"),
      agreementId: queryString(query, "agreementId"),
      from: queryString(query, "from"),
      to: queryString(query, "to"),
      sourceType: queryString(query, "sourceType"),
      accountId: queryString(query, "accountId"),
    });
  });
  app.get("/api/v1/ledger/entries/:id", async (request) => getEntry(db, actor(request), (request.params as { id: string }).id));
  app.post("/api/v1/ledger/entries/preview", async (request) => previewManual(db, actor(request), request.body as never));
  app.post("/api/v1/ledger/entries", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/entries", async (tx, recordId) =>
      postManual(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.post("/api/v1/ledger/entries/:id/reverse", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/entries/:id/reverse", async (tx, recordId) =>
      reverseEntry(tx, actor(request), (request.params as { id: string }).id, request.body as never, request.correlationId, recordId),
    ),
  );
  app.post("/api/v1/ledger/entries/:id/adjust", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/entries/:id/adjust", async (tx, recordId) =>
      adjustEntry(tx, actor(request), (request.params as { id: string }).id, request.body as never, request.correlationId, recordId),
    ),
  );
  app.post("/api/v1/ledger/opening-balances/preview", async (request) =>
    previewOpeningBalances(db, actor(request), request.body as never),
  );
  app.post("/api/v1/ledger/opening-balances", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/opening-balances", async (tx, recordId) =>
      postOpeningBalances(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );

  app.post("/api/v1/ledger/charges/preview", async (request) => previewCharge(db, actor(request), request.body as never));
  app.post("/api/v1/ledger/charges", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/charges", async (tx, recordId) =>
      postCharge(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.get("/api/v1/ledger/charges", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listCharges(db, actor(request), parsePage(query), {
      holdingEntityId: queryString(query, "holdingEntityId"),
      agreementId: queryString(query, "agreementId"),
      partyId: queryString(query, "partyId"),
      assetId: queryString(query, "assetId"),
      spaceId: queryString(query, "spaceId"),
    });
  });
  app.get("/api/v1/ledger/charges/:id", async (request) => getCharge(db, actor(request), (request.params as { id: string }).id));

  app.post("/api/v1/ledger/payments/preview", async (request) => previewPayment(db, actor(request), request.body as never));
  app.post("/api/v1/ledger/payments", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/payments", async (tx, recordId) =>
      postPayment(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.get("/api/v1/ledger/payments", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listPayments(db, actor(request), parsePage(query), {
      holdingEntityId: queryString(query, "holdingEntityId"),
      agreementId: queryString(query, "agreementId"),
      partyId: queryString(query, "partyId"),
    });
  });
  app.get("/api/v1/ledger/payments/:id", async (request) => getPayment(db, actor(request), (request.params as { id: string }).id));
  app.post("/api/v1/ledger/payments/:id/allocations", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/payments/:id/allocations", async (tx, recordId) =>
      allocatePayment(tx, actor(request), (request.params as { id: string }).id, (request.body as { allocations: never }).allocations ?? [], request.correlationId, recordId),
    ),
  );
  app.post("/api/v1/ledger/credits/allocate", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/credits/allocate", async (tx, recordId) =>
      allocateCredit(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.post("/api/v1/ledger/credits/refund", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/credits/refund", async (tx, recordId) =>
      refundCredit(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.get("/api/v1/ledger/statements", async (request) => {
    const query = request.query as Record<string, unknown>;
    return tenantStatement(db, actor(request), {
      agreementId: queryString(query, "agreementId"),
      partyId: queryString(query, "partyId"),
    });
  });
  app.get("/api/v1/ledger/aging", async (request) => {
    const query = request.query as Record<string, unknown>;
    return agingReport(db, actor(request), queryString(query, "asOf") ?? new Date().toISOString().slice(0, 10), {
      portfolioId: queryString(query, "portfolioId"),
      holdingEntityId: queryString(query, "holdingEntityId"),
      assetId: queryString(query, "assetId"),
      spaceId: queryString(query, "spaceId"),
      partyId: queryString(query, "partyId"),
    });
  });

  app.post("/api/v1/ledger/expenses/preview", async (request) => previewExpense(db, actor(request), request.body as never));
  app.post("/api/v1/ledger/expenses", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/expenses", async (tx, recordId) =>
      postExpense(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.get("/api/v1/ledger/expenses", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listExpenses(db, actor(request), parsePage(query), {
      holdingEntityId: queryString(query, "holdingEntityId"),
      assetId: queryString(query, "assetId"),
      spaceId: queryString(query, "spaceId"),
    });
  });
  app.get("/api/v1/ledger/expenses/:id", async (request) => getExpense(db, actor(request), (request.params as { id: string }).id));
  app.post("/api/v1/ledger/expenses/:id/payments/preview", async (request) =>
    previewBillPayment(db, actor(request), (request.params as { id: string }).id, Number((request.body as { amountCents?: number }).amountCents ?? 0)),
  );
  app.post("/api/v1/ledger/expenses/:id/payments", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/expenses/:id/payments", async (tx, recordId) =>
      payBill(tx, actor(request), (request.params as { id: string }).id, request.body as never, request.correlationId, recordId),
    ),
  );

  app.get("/api/v1/ledger/deposits", async (request) => {
    const agreementId = queryString(request.query as Record<string, unknown>, "agreementId");
    if (!agreementId) throw badRequest("agreementId is required");
    return depositSummary(db, actor(request), agreementId);
  });
  app.post("/api/v1/ledger/deposits/receipts", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/deposits/receipts", async (tx, recordId) =>
      receiveDeposit(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );
  app.post("/api/v1/ledger/deposits/settlements/preview", async (request) =>
    previewSettlement(db, actor(request), request.body as never),
  );
  app.post("/api/v1/ledger/deposits/settlements", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/deposits/settlements", async (tx, recordId) =>
      postSettlement(tx, actor(request), request.body as never, request.correlationId, recordId),
    ),
  );

  app.get("/api/v1/ledger/bank-accounts", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listBankAccounts(db, actor(request), parsePage(query), queryString(query, "holdingEntityId"));
  });
  app.post("/api/v1/ledger/bank-accounts", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/bank-accounts", async (tx) =>
      createBankAccount(tx, actor(request), request.body as never, request.correlationId),
    ),
  );
  app.get("/api/v1/ledger/bank-accounts/:id", async (request) =>
    getBankAccount(db, actor(request), (request.params as { id: string }).id),
  );
  app.post("/api/v1/ledger/bank-accounts/:id/imports/preview", async (request) =>
    previewImport(db, actor(request), (request.params as { id: string }).id, request.body as never),
  );
  app.post("/api/v1/ledger/bank-accounts/:id/imports", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/bank-accounts/:id/imports", async (tx) =>
      commitImport(tx, actor(request), (request.params as { id: string }).id, request.body as never, request.correlationId),
    ),
  );
  app.get("/api/v1/ledger/bank-accounts/:id/statement-lines", async (request) =>
    listStatementLines(db, actor(request), (request.params as { id: string }).id, parsePage(request.query as Record<string, unknown>)),
  );
  app.get("/api/v1/ledger/bank-accounts/:id/journal-lines", async (request) =>
    listUnmatchedJournalLines(db, actor(request), (request.params as { id: string }).id),
  );
  app.get("/api/v1/ledger/statement-lines/:id/suggestions", async (request) =>
    suggestionsForLine(db, actor(request), (request.params as { id: string }).id),
  );
  app.post("/api/v1/ledger/matches", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/matches", async (tx) =>
      confirmMatch(tx, actor(request), request.body as never, request.correlationId),
    ),
  );
  app.post("/api/v1/ledger/matches/:id/unmatch", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/matches/:id/unmatch", async (tx) =>
      unmatch(tx, actor(request), (request.params as { id: string }).id, String((request.body as { reason?: string }).reason ?? ""), request.correlationId),
    ),
  );
  app.post("/api/v1/ledger/statement-lines/:id/create-entry", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/statement-lines/:id/create-entry", async (tx, recordId) =>
      createEntryFromLine(tx, actor(request), (request.params as { id: string }).id, request.body as never, request.correlationId, recordId),
    ),
  );
  app.get("/api/v1/ledger/reconciliations", async (request) => {
    const query = request.query as Record<string, unknown>;
    return listReconciliations(db, actor(request), parsePage(query), queryString(query, "bankAccountId"));
  });
  app.post("/api/v1/ledger/reconciliations", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/reconciliations", async (tx) =>
      createReconciliation(tx, actor(request), request.body as never, request.correlationId),
    ),
  );
  app.get("/api/v1/ledger/reconciliations/:id", async (request) =>
    getReconciliation(db, actor(request), (request.params as { id: string }).id),
  );
  app.post("/api/v1/ledger/reconciliations/:id/complete", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/reconciliations/:id/complete", async (tx) =>
      completeReconciliation(tx, actor(request), (request.params as { id: string }).id, request.correlationId),
    ),
  );
  app.post("/api/v1/ledger/reconciliations/:id/reopen", async (request, reply) =>
    financialPost(request, reply, db, "POST /ledger/reconciliations/:id/reopen", async (tx) =>
      reopenReconciliation(tx, actor(request), (request.params as { id: string }).id, String((request.body as { reason?: string }).reason ?? ""), request.correlationId),
    ),
  );

  const reportFilters = (query: Record<string, unknown>) => ({
    from: queryString(query, "from"),
    to: queryString(query, "to"),
    asOf: queryString(query, "asOf"),
    portfolioId: queryString(query, "portfolioId"),
    holdingEntityId: queryString(query, "holdingEntityId"),
    assetId: queryString(query, "assetId"),
    spaceId: queryString(query, "spaceId"),
    accountId: queryString(query, "accountId"),
  });
  app.get("/api/v1/ledger/reports/profit-and-loss", async (request) =>
    profitAndLoss(db, actor(request), reportFilters(request.query as Record<string, unknown>)),
  );
  app.get("/api/v1/ledger/reports/noi", async (request) =>
    noiReport(db, actor(request), reportFilters(request.query as Record<string, unknown>)),
  );
  app.get("/api/v1/ledger/reports/cash-flow", async (request) =>
    cashFlowReport(db, actor(request), reportFilters(request.query as Record<string, unknown>)),
  );
  app.get("/api/v1/ledger/reports/trial-balance", async (request) =>
    trialBalance(db, actor(request), reportFilters(request.query as Record<string, unknown>)),
  );
  app.get("/api/v1/ledger/reports/general-ledger", async (request) =>
    generalLedger(db, actor(request), reportFilters(request.query as Record<string, unknown>)),
  );

  app.get("/api/v1/ledger/books/by-entity/:id", async (request) => {
    const id = (request.params as { id: string }).id;
    return getBookForActor(db, actor(request), id);
  });
}
