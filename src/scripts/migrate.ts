import { migrate } from "../db/migrate.js";
import { openDatabase } from "../db/open.js";
import { resolveDbDriver } from "../config.js";

async function main(): Promise<void> {
  if (process.env.SYS_REQUIRE_POSTGRES === "1") {
    if (resolveDbDriver() !== "postgres" || !process.env.SYS_PG_URL?.trim()) {
      throw new Error("PostgreSQL is required");
    }
  }
  const db = openDatabase();
  try {
    if (process.env.SYS_REQUIRE_POSTGRES === "1" && db.driver !== "postgres") {
      throw new Error("PostgreSQL is required");
    }
    const ran = await migrate(db);
    console.log(JSON.stringify({ driver: db.driver, applied: ran }));
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Migration failed");
  process.exit(1);
});
