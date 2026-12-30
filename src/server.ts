import { migrate } from "./db/migrate.js";
import { openDatabase, resolveDbPath } from "./db/database.js";
import { buildApp, resolveBindHost, resolveBindPort } from "./app.js";

async function main(): Promise<void> {
  const db = openDatabase(resolveDbPath());
  migrate(db);
  const app = await buildApp({ db, apiToken: process.env.SYS_API_TOKEN ?? null, logger: true });
  const host = resolveBindHost();
  const port = resolveBindPort();
  await app.listen({ host, port });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed to start");
  process.exit(1);
});
