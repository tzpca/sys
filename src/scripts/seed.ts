import { migrate } from "../db/migrate.js";
import { openDatabase } from "../db/open.js";
import { newId, nowIso, normalizeText } from "../ids.js";
import { hashPassword } from "../modules/auth/password.js";
import type { Role } from "../modules/auth/rbac.js";

async function insertUser(
  db: Awaited<ReturnType<typeof openDatabase>>,
  email: string,
  fullName: string,
  role: Role,
  password: string,
): Promise<string> {
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO users (
      id, email, full_name, password_hash, role, is_active, mfa_enabled,
      mfa_secret_encrypted, mfa_recovery_codes_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, NULL, ?, ?)`,
    [id, email, fullName, await hashPassword(password), role, now, now],
  );
  return id;
}

async function main(): Promise<void> {
  const db = openDatabase();
  await migrate(db);
  const existing = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM holding_entities");
  if (Number(existing?.n ?? 0) > 0) {
    await db.close();
    console.log("Synthetic seed already present");
    return;
  }
  const now = nowIso();
  const portfolioId = newId();
  await db.run(
    "INSERT INTO portfolios (id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
    [portfolioId, "Sample Portfolio", "Synthetic demo portfolio", now, now],
  );
  const entityA = newId();
  const entityB = newId();
  await db.run(
    `INSERT INTO holding_entities (
      id, portfolio_id, legal_name, ownership_splits_json, tax_jurisdiction, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [entityA, portfolioId, "North Sample Holdings", "[]", "Sample Region", "Synthetic entity A", now, now],
  );
  await db.run(
    `INSERT INTO holding_entities (
      id, portfolio_id, legal_name, ownership_splits_json, tax_jurisdiction, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [entityB, portfolioId, "South Sample Holdings", "[]", "Sample Region", "Synthetic entity B", now, now],
  );

  const assetA = newId();
  const assetB = newId();
  await db.run(
    `INSERT INTO assets (id, holding_entity_id, name, address, asset_class, currency, notes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'CAD', ?, 'active', ?, ?)`,
    [assetA, entityA, "Harbor Sample Campus", "Sample Campus North", "mixed", "Synthetic asset", now, now],
  );
  await db.run(
    `INSERT INTO assets (id, holding_entity_id, name, address, asset_class, currency, notes, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'CAD', ?, 'active', ?, ?)`,
    [assetB, entityB, "Prairie Sample Yard", "Sample Campus South", "industrial", "Synthetic asset", now, now],
  );

  const building = newId();
  const floor = newId();
  const suite = newId();
  const stall = newId();
  const land = newId();
  const storage = newId();
  const residence = newId();
  const industrial = newId();
  const spaces: Array<[string, string, string | null, string, string, string, number]> = [
    [building, assetA, null, "BLDG-A", "Sample Building", "commercial", 12000],
    [floor, assetA, building, "FL-1", "Sample Floor", "commercial", 4000],
    [suite, assetA, floor, "STE-100", "Sample Suite", "commercial", 1200],
    [stall, assetA, floor, "PK-01", "Sample Stall", "parking", 180],
    [residence, assetA, building, "RES-2", "Sample Residence", "residential", 900],
    [land, assetB, null, "LAND-1", "Sample Land Parcel", "land", 20000],
    [storage, assetB, null, "ST-1", "Sample Storage Bay", "storage", 600],
    [industrial, assetB, null, "IND-1", "Sample Industrial Bay", "industrial", 8000],
  ];
  const campusPin = JSON.stringify({ type: "Point", coordinates: [12.34, 56.78] });
  const campusBoundary = JSON.stringify({
    type: "Polygon",
    coordinates: [[[12.339, 56.779], [12.342, 56.779], [12.342, 56.781], [12.339, 56.781], [12.339, 56.779]]],
  });
  const suiteBoundary = JSON.stringify({
    type: "Polygon",
    coordinates: [[[12.3394, 56.7794], [12.3404, 56.7794], [12.3404, 56.7802], [12.3394, 56.7802], [12.3394, 56.7794]]],
  });
  const stallBoundary = JSON.stringify({
    type: "Polygon",
    coordinates: [[[12.3406, 56.7794], [12.3412, 56.7794], [12.3412, 56.7800], [12.3406, 56.7800], [12.3406, 56.7794]]],
  });
  await db.run(
    `INSERT INTO asset_spatial_versions (
      id, asset_id, version_number, pin_geojson, boundary_geojson, effective_from, effective_to,
      actor_user_id, reason, created_at
    ) VALUES (?, ?, 1, ?, ?, '2025-01-01', NULL, NULL, 'seed', ?)`,
    [newId(), assetA, campusPin, campusBoundary, now],
  );
  await db.run(
    `INSERT INTO asset_spatial_versions (
      id, asset_id, version_number, pin_geojson, boundary_geojson, effective_from, effective_to,
      actor_user_id, reason, created_at
    ) VALUES (?, ?, 1, NULL, NULL, '2025-01-01', NULL, NULL, 'seed', ?)`,
    [newId(), assetB, now],
  );

  const geometryByCode: Record<string, string | null> = {
    "STE-100": suiteBoundary,
    "PK-01": stallBoundary,
  };
  for (const [id, assetId, parent, code, name, type, area] of spaces) {
    await db.run(
      `INSERT INTO spaces (
        id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status,
        effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'active', '2025-01-01', NULL, ?, NULL, ?, ?)`,
      [id, assetId, parent, code, name, type, area, geometryByCode[code] ?? null, now, now],
    );
    await db.run(
      `INSERT INTO space_spatial_versions (
        id, space_id, version_number, parent_space_id, area_sq_ft, is_exclusive, geometry_geojson,
        floorplan_id, floorplan_geometry_json, effective_from, effective_to, change_kind, operation_id,
        actor_user_id, reason, created_at
      ) VALUES (?, ?, 1, ?, ?, 1, ?, NULL, NULL, '2025-01-01', NULL, 'initial', NULL, NULL, 'seed', ?)`,
      [newId(), id, parent, area, geometryByCode[code] ?? null, now],
    );
  }

  const retiredId = newId();
  const successorA = newId();
  const successorB = newId();
  const operationId = newId();
  await db.run(
    `INSERT INTO spaces (
      id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status,
      effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at
    ) VALUES (?, ?, ?, 'SPL-OLD', 'Sample Split Original', 'storage', 600, 1, 'retired', '2025-01-01', ?, NULL, NULL, ?, ?)`,
    [retiredId, assetB, null, now.slice(0, 10), now, now],
  );
  await db.run(
    `INSERT INTO spaces (
      id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status,
      effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at
    ) VALUES (?, ?, NULL, 'SPL-A', 'Sample Split A', 'storage', 300, 1, 'active', ?, NULL, NULL, NULL, ?, ?)`,
    [successorA, assetB, now.slice(0, 10), now, now],
  );
  await db.run(
    `INSERT INTO spaces (
      id, asset_id, parent_space_id, code, name, space_type, area_sq_ft, is_exclusive, status,
      effective_from, effective_to, geometry_geojson, floorplan_overlay_json, created_at, updated_at
    ) VALUES (?, ?, NULL, 'SPL-B', 'Sample Split B', 'storage', 300, 1, 'active', ?, NULL, NULL, NULL, ?, ?)`,
    [successorB, assetB, now.slice(0, 10), now, now],
  );
  for (const [spaceId, parent, area, from, kind] of [
    [retiredId, null, 600, "2025-01-01", "retire"],
    [successorA, null, 300, now.slice(0, 10), "split"],
    [successorB, null, 300, now.slice(0, 10), "split"],
  ] as Array<[string, string | null, number, string, string]>) {
    await db.run(
      `INSERT INTO space_spatial_versions (
        id, space_id, version_number, parent_space_id, area_sq_ft, is_exclusive, geometry_geojson,
        floorplan_id, floorplan_geometry_json, effective_from, effective_to, change_kind, operation_id,
        actor_user_id, reason, created_at
      ) VALUES (?, ?, 1, ?, ?, 1, NULL, NULL, NULL, ?, NULL, ?, ?, NULL, 'seed lineage', ?)`,
      [newId(), spaceId, parent, area, from, kind, operationId, now],
    );
  }

  const occupant = newId();
  const vendor = newId();
  const owner = newId();
  const parties: Array<[string, string, string, string, string]> = [
    [occupant, "organization", "Example Occupant Co", "occupant.demo@example.com", "555-0101"],
    [vendor, "organization", "Example Vendor LLC", "vendor.demo@example.com", "555-0102"],
    [owner, "person", "Example Owner", "owner.demo@example.com", "555-0103"],
  ];
  for (const [id, kind, name, email, phone] of parties) {
    await db.run(
      `INSERT INTO parties (
        id, kind, display_name, normalized_name, email, normalized_email, phone, address,
        tax_profile_json, insurance_profile_json, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'Synthetic party', ?, ?)`,
      [id, kind, name, normalizeText(name), email, normalizeText(email), phone, "Sample mailing locality", now, now],
    );
  }
  await db.run(
    "INSERT INTO party_roles (id, party_id, role, holding_entity_id, notes, created_at) VALUES (?, ?, 'occupant', ?, NULL, ?)",
    [newId(), occupant, entityA, now],
  );
  await db.run(
    "INSERT INTO party_roles (id, party_id, role, holding_entity_id, notes, created_at) VALUES (?, ?, 'vendor', ?, NULL, ?)",
    [newId(), vendor, entityA, now],
  );
  await db.run(
    "INSERT INTO party_roles (id, party_id, role, holding_entity_id, notes, created_at) VALUES (?, ?, 'owner_partner', ?, NULL, ?)",
    [newId(), owner, entityA, now],
  );

  const demoPassword = process.env.SYS_SEED_DEMO_PASSWORD;
  let actorId: string | null = null;
  if (demoPassword) {
    actorId = await insertUser(db, "admin.demo@example.com", "Demo Admin", "owner_admin", demoPassword);
    const operatorId = await insertUser(
      db,
      "operator.demo@example.com",
      "Demo Operator",
      "operator_manager",
      demoPassword,
    );
    await insertUser(db, "accountant.demo@example.com", "Demo Accountant", "accountant_bookkeeper", demoPassword);
    const viewerId = await insertUser(db, "viewer.demo@example.com", "Demo Viewer", "viewer", demoPassword);
    await db.run(
      "INSERT INTO user_entity_scopes (id, user_id, holding_entity_id, portfolio_id, created_at) VALUES (?, ?, ?, NULL, ?)",
      [newId(), operatorId, entityA, now],
    );
    await db.run(
      "INSERT INTO user_entity_scopes (id, user_id, holding_entity_id, portfolio_id, created_at) VALUES (?, ?, ?, NULL, ?)",
      [newId(), viewerId, entityA, now],
    );
  }

  const agreementId = newId();
  await db.run(
    `INSERT INTO agreements (
      id, holding_entity_id, code, status, current_version_number, start_date, end_date,
      move_out_date, termination_reason, created_at, updated_at
    ) VALUES (?, ?, 'AGR-0001', 'active', 1, '2026-01-01', '2026-12-31', NULL, NULL, ?, ?)`,
    [agreementId, entityA, now, now],
  );
  await db.run(
    `INSERT INTO agreement_versions (
      id, agreement_id, version_number, change_type, effective_date, start_date, end_date,
      base_rent_cents, currency, deposit_cents, escalation_type, escalation_value_json,
      nnn_cam_clauses_json, notes, created_by, created_at
    ) VALUES (?, ?, 1, 'initial', '2026-01-01', '2026-01-01', '2026-12-31', 250000, 'CAD', 250000, 'fixed_percent', ?, ?, 'Synthetic lease', ?, ?)`,
    [newId(), agreementId, JSON.stringify({ percentBps: 300 }), JSON.stringify({ cam: true }), actorId, now],
  );
  await db.run("INSERT INTO agreement_spaces (agreement_id, space_id) VALUES (?, ?)", [agreementId, suite]);
  const suiteVersion = await db.get<{ id: string }>(
    "SELECT id FROM space_spatial_versions WHERE space_id = ? AND version_number = 1",
    [suite],
  );
  if (suiteVersion) {
    await db.run(
      `INSERT INTO agreement_space_footprints (
        agreement_id, space_id, space_spatial_version_id, backfilled, captured_at
      ) VALUES (?, ?, ?, 1, ?)`,
      [agreementId, suite, suiteVersion.id, now],
    );
  }
  await db.run(
    `INSERT INTO space_operations (
      id, kind, asset_id, holding_entity_id, effective_date, common_area_remainder_sq_ft,
      occupancy_resolution, reason, actor_user_id, created_at
    ) VALUES (?, 'split', ?, ?, ?, 0, 'none', 'Synthetic split example', ?, ?)`,
    [operationId, assetB, entityB, now.slice(0, 10), actorId, now],
  );
  await db.run(
    "INSERT INTO space_lineage (operation_id, predecessor_space_id, successor_space_id) VALUES (?, ?, ?)",
    [operationId, retiredId, successorA],
  );
  await db.run(
    "INSERT INTO space_lineage (operation_id, predecessor_space_id, successor_space_id) VALUES (?, ?, ?)",
    [operationId, retiredId, successorB],
  );
  const floorplanId = newId();
  const floorplanVersionId = newId();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  );
  await db.run(
    `INSERT INTO floorplans (id, asset_id, space_id, name, current_version_number, created_at, updated_at)
     VALUES (?, ?, ?, 'Sample Floor Plan', 1, ?, ?)`,
    [floorplanId, assetA, floor, now, now],
  );
  await db.run(
    `INSERT INTO floorplan_versions (
      id, floorplan_id, version_number, content_type, byte_size, width_px, height_px, image_bytes,
      overlay_bounds_json, rotation_deg, opacity, actor_user_id, created_at
    ) VALUES (?, ?, 1, 'image/png', ?, 1, 1, ?, NULL, 0, 1, ?, ?)`,
    [floorplanVersionId, floorplanId, png.byteLength, png, actorId, now],
  );
  await db.run("INSERT INTO agreement_parties (agreement_id, party_id, role) VALUES (?, ?, 'occupant')", [
    agreementId,
    occupant,
  ]);
  await db.run(
    `INSERT INTO agreement_events (id, agreement_id, event_type, actor_user_id, summary, payload_json, occurred_at)
     VALUES (?, ?, 'activated', ?, 'Synthetic agreement activated', '{}', ?)`,
    [newId(), agreementId, actorId, now],
  );

  if (actorId) {
    const { ensureBook } = await import("../modules/ledger/books.js");
    const { postCharge } = await import("../modules/ledger/charges.js");
    const { postPayment } = await import("../modules/ledger/payments.js");
    const { postExpense } = await import("../modules/ledger/expenses.js");
    const { receiveDeposit } = await import("../modules/ledger/deposits.js");
    const { createBankAccount, commitImport } = await import("../modules/ledger/banking.js");
    const actor = {
      id: actorId,
      email: "admin.demo@example.com",
      fullName: "Demo Admin",
      role: "owner_admin" as const,
      isActive: true,
      mfaEnabled: false,
      scopes: { holdingEntityIds: [], directHoldingEntityIds: [], portfolioIds: [] },
    };
    await db.transaction(async (tx) => {
      await ensureBook(tx, actor, entityA, "CAD", "seed", "2026-01-01");
    });
    const seedKey = async (id: string) => {
      await db.run(
        `INSERT INTO idempotency_keys (id, actor_user_id, route, key, request_hash, response_status, response_json, created_at)
         VALUES (?, ?, ?, ?, ?, 200, '{}', ?)`,
        [id, actorId, "seed", id, id, now],
      );
    };
    await seedKey("seed-charge");
    await seedKey("seed-pay");
    await seedKey("seed-exp");
    await seedKey("seed-dep");
    const charge = await db.transaction(async (tx) =>
      postCharge(tx, actor, {
        agreementId,
        chargeType: "rent",
        serviceStart: "2026-01-01",
        serviceEnd: "2026-01-31",
        dueDate: "2026-01-01",
      }, "seed", "seed-charge"),
    );
    await db.transaction(async (tx) =>
      postPayment(tx, actor, {
        partyId: occupant,
        agreementId,
        amountCents: 100000,
        paymentDate: "2026-01-10",
        method: "cheque",
        reference: "CHK-DEMO",
        allocations: [{ chargeId: String(charge.id), amountCents: 100000 }],
      }, "seed", "seed-pay"),
    );
    const repairs = await db.get<{ id: string }>(
      `SELECT a.id FROM ledger_accounts a JOIN ledger_books b ON b.id = a.book_id
       WHERE b.holding_entity_id = ? AND a.code = '5000'`,
      [entityA],
    );
    if (repairs) {
      await db.transaction(async (tx) =>
        postExpense(tx, actor, {
          holdingEntityId: entityA,
          vendorPartyId: vendor,
          accountId: repairs.id,
          amountCents: 25000,
          expenseDate: "2026-01-12",
          paidNow: true,
        }, "seed", "seed-exp"),
      );
    }
    await db.transaction(async (tx) =>
      receiveDeposit(tx, actor, { agreementId, amountCents: 250000, receiptDate: "2026-01-02", partyId: occupant }, "seed", "seed-dep"),
    );
    const cash = await db.get<{ id: string }>(
      `SELECT a.id FROM ledger_accounts a JOIN ledger_books b ON b.id = a.book_id
       WHERE b.holding_entity_id = ? AND a.system_key = 'cash_operating'`,
      [entityA],
    );
    if (cash) {
      const bank = await db.transaction(async (tx) =>
        createBankAccount(tx, actor, { holdingEntityId: entityA, name: "Sample Operating Bank", ledgerAccountId: cash.id, last4: "0000" }, "seed"),
      );
      await db.transaction(async (tx) =>
        commitImport(tx, actor, String(bank.id), {
          csvText: "date,description,amount,reference\n2026-01-10,Sample cheque deposit,1000.00,CHK-DEMO",
          mapping: { date: "date", description: "description", amount: "amount", reference: "reference" },
        }, "seed"),
      );
    }
  }

  const { storageIsAvailable, getStorageAdapter, newObjectKey } = await import("../modules/vault/storage.js");
  const { todayUtc } = await import("../clock.js");
  const today = todayUtc();
  const woOpen = newId();
  await db.run(
    `INSERT INTO work_orders (
      id, holding_entity_id, number, asset_id, space_id, title, description, category, priority,
      assignee_user_id, vendor_party_id, due_date, estimated_cost_cents, currency, status, completion_notes,
      cancel_reason, maintenance_schedule_id, occurrence_date, inspection_id, version, created_at, updated_at
    ) VALUES (?, ?, 'WO-000001', ?, ?, 'Sample lobby latch', 'Synthetic work order', 'repair', 'normal', NULL, NULL, ?, 15000, 'CAD', 'open', NULL, NULL, NULL, NULL, NULL, 1, ?, ?)`,
    [woOpen, entityA, assetA, suite, today, now, now],
  );
  const scheduleId = newId();
  await db.run(
    `INSERT INTO maintenance_schedules (
      id, holding_entity_id, title, asset_id, space_id, instructions, checklist_json, priority,
      assignee_user_id, vendor_party_id, start_date, anchor_day, frequency, "interval", next_due_date,
      state, version, created_at, updated_at
    ) VALUES (?, ?, 'Sample monthly filter', ?, ?, 'Replace sample filter', '[]', 'normal', NULL, NULL, ?, 1, 'monthly', 1, ?, 'active', 1, ?, ?)`,
    [scheduleId, entityA, assetA, suite, today, today, now, now],
  );
  const coiSoon = newId();
  const expirySoon = new Date(`${today}T00:00:00Z`);
  expirySoon.setUTCDate(expirySoon.getUTCDate() + 7);
  await db.run(
    `INSERT INTO cois (
      id, holding_entity_id, insured_party_id, holder_name, asset_id, space_id, agreement_id, insurer, policy_number,
      coverage_type, coverage_amount_cents, currency, effective_date, expiry_date, vault_document_id,
      supersedes_coi_id, superseded_by_coi_id, version, created_at, updated_at
    ) VALUES (?, ?, ?, 'Sample Holder', ?, ?, NULL, 'Sample Mutual', 'POL-DEMO-7', 'general', 100000000, 'CAD', ?, ?, NULL, NULL, NULL, 1, ?, ?)`,
    [coiSoon, entityA, occupant, assetA, suite, today, expirySoon.toISOString().slice(0, 10), now, now],
  );
  await db.run(
    `INSERT INTO critical_dates (
      id, holding_entity_id, title, type, due_date, target_type, target_id, assignee_user_id, notes, status, status_reason, version, created_at, updated_at
    ) VALUES (?, ?, 'Sample custom deadline', 'custom', ?, 'asset', ?, NULL, 'Synthetic critical date', 'open', NULL, 1, ?, ?)`,
    [newId(), entityA, today, assetA, now, now],
  );
  if (storageIsAvailable()) {
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
    const key = newObjectKey();
    const stored = await getStorageAdapter().put(key, pdf);
    const fileId = newId();
    const triageId = newId();
    await db.run(
      `INSERT INTO stored_files (
        id, holding_entity_id, storage_adapter, object_key, original_filename, content_type, byte_size, sha256,
        encryption_alg, encryption_key_id, page_count, width_px, height_px, uploaded_by, created_at
      ) VALUES (?, ?, ?, ?, 'sample-receipt.pdf', 'application/pdf', ?, ?, 'AES-256-GCM', ?, 1, NULL, NULL, NULL, ?)`,
      [fileId, entityA, getStorageAdapter().name, key, stored.byteSize, stored.sha256, stored.keyId, now],
    );
    await db.run(
      `INSERT INTO triage_items (
        id, holding_entity_id, stored_file_id, uploaded_by, detected_category, selected_category, sensitivity,
        extraction_state, review_state, draft_json, suggested_links_json, rejection_reason, vault_document_id,
        replacement_for_document_id, suggested_target_json, version, created_at, updated_at
      ) VALUES (?, ?, ?, NULL, 'receipt', 'receipt', 'financial', 'manual', 'awaiting_review', NULL, NULL, NULL, NULL, NULL, NULL, 1, ?, ?)`,
      [triageId, entityA, fileId, now, now],
    );
  }

  await db.close();
  console.log("Synthetic demo data loaded");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Seed failed");
  process.exit(1);
});
