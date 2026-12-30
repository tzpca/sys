import { migrate } from "./db/migrate.js";
import { openDatabase } from "./db/open.js";
import { buildApp, resolveBindHost, resolveBindPort } from "./app.js";

async function main(): Promise<void> {
  const db = openDatabase();
  await migrate(db);
  const app = await buildApp({ db, logger: true });
  await app.listen({ host: resolveBindHost(), port: resolveBindPort() });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed to start");
  process.exit(1);
});
