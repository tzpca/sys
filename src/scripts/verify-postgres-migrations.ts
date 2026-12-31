import { migrate } from "../db/migrate.js";
import { openDatabase } from "../db/open.js";
import { resolveDbDriver } from "../config.js";

const EXPECTED = [
  "0001_v2_core.sql",
  "0002_v2_ledger.sql",
  "0003_v2_atlas.sql",
  "0004_v2_vault_operations.sql",
  "0005_postgres_parity.sql",
];

async function main(): Promise<void> {
  if (resolveDbDriver() !== "postgres" || !process.env.SYS_PG_URL?.trim()) {
    throw new Error("PostgreSQL is required");
  }
  const db = openDatabase();
  try {
    if (db.driver !== "postgres") {
      throw new Error("PostgreSQL is required");
    }
    const rows = await db.all<{ id: string }>("SELECT id FROM schema_migrations ORDER BY id");
    const ids = rows.map((row) => row.id);
    if (ids.length !== EXPECTED.length || ids.some((id, index) => id !== EXPECTED[index])) {
      throw new Error("schema_migrations does not contain 0001 through 0005 in order");
    }
    const ran = await migrate(db);
    if (ran.length !== 0) {
      throw new Error("Second migration run applied unexpected files");
    }
    console.log(JSON.stringify({ driver: db.driver, migrations: ids, reapplied: ran }));
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "PostgreSQL migration verification failed");
  process.exit(1);
});
