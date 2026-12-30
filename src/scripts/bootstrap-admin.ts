import { migrate } from "../db/migrate.js";
import { openDatabase } from "../db/open.js";
import { bootstrapAdmin, countUsers } from "../modules/auth/service.js";

async function main(): Promise<void> {
  const email = process.env.SYS_BOOTSTRAP_EMAIL?.trim();
  const password = process.env.SYS_BOOTSTRAP_PASSWORD ?? "";
  const fullName = process.env.SYS_BOOTSTRAP_NAME?.trim() || "Administrator";
  if (!email || !password) {
    throw new Error("Set SYS_BOOTSTRAP_EMAIL and SYS_BOOTSTRAP_PASSWORD to bootstrap the first administrator");
  }
  const db = openDatabase();
  await migrate(db);
  if ((await countUsers(db)) > 0) {
    throw new Error("Bootstrap is only allowed when no users exist");
  }
  await bootstrapAdmin(db, { fullName, email, password }, "cli-bootstrap");
  await db.close();
  console.log("First administrator created");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Bootstrap failed");
  process.exit(1);
});
