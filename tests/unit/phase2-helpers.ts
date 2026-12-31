import type { FastifyInstance } from "fastify";
import { json } from "./helpers.js";

let keySeq = 0;

export function idemHeaders(cookie: string, extra: Record<string, string> = {}) {
  keySeq += 1;
  return { cookie, "idempotency-key": `test-key-${keySeq}-${Date.now()}`, ...extra };
}

export async function setupLedger(
  app: FastifyInstance,
  cookie: string,
  holdingEntityId: string,
  periodStart = "2026-01-01",
) {
  return json(
    app,
    "POST",
    "/api/v1/ledger/books",
    { holdingEntityId, periodStart, currency: "CAD" },
    idemHeaders(cookie),
  );
}

export async function createActiveAgreement(
  app: FastifyInstance,
  cookie: string,
  seeded: { entityA: { id: string }; space: { id: string }; party: { id: string } },
  extras: Record<string, unknown> = {},
) {
  const created = await json(
    app,
    "POST",
    "/api/v1/agreements",
    {
      holdingEntityId: seeded.entityA.id,
      spaceIds: [seeded.space.id],
      parties: [{ partyId: seeded.party.id, role: "occupant" }],
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      baseRentCents: 100000,
      depositCents: 50000,
      escalationType: "none",
      activate: true,
      ...extras,
    },
    { cookie },
  );
  return created.body;
}

export async function accountByKey(app: FastifyInstance, cookie: string, holdingEntityId: string, systemKey: string) {
  const list = await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${holdingEntityId}&limit=200`, undefined, { cookie });
  return list.body.items.find((item: { systemKey: string }) => item.systemKey === systemKey);
}

export async function accountByCode(app: FastifyInstance, cookie: string, holdingEntityId: string, code: string) {
  const list = await json(app, "GET", `/api/v1/ledger/accounts?holdingEntityId=${holdingEntityId}&limit=200`, undefined, { cookie });
  return list.body.items.find((item: { code: string }) => item.code === code);
}
