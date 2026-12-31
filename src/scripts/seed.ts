export { runSeed } from "./seed/run.js";

const entry = process.argv[1] ?? "";
if (entry.endsWith("seed.js") || entry.endsWith("seed.ts")) {
  const { runSeed } = await import("./seed/run.js");
  runSeed().catch((error) => {
    console.error(error instanceof Error ? error.message : "Seed failed");
    process.exit(1);
  });
}
