import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (process.env.SYS_DB_DRIVER !== "postgres") {
  fail("SYS_DB_DRIVER=postgres is required");
}
if (!process.env.SYS_PG_URL?.trim()) {
  fail("SYS_PG_URL is required");
}
if (process.env.SYS_REQUIRE_POSTGRES === "1" && process.env.SYS_DB_DRIVER !== "postgres") {
  fail("PostgreSQL is required");
}

const client = new pg.Client({ connectionString: process.env.SYS_PG_URL });
try {
  await client.connect();
  await client.query("SELECT 1");
} catch {
  fail("PostgreSQL is unavailable");
} finally {
  await client.end().catch(() => undefined);
}

const sourceDir = join(process.cwd(), "tests", "unit");
const compiledDir = join(process.cwd(), "dist-test", "tests", "unit");
const expected = readdirSync(sourceDir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort();
if (expected.length === 0) {
  fail("No unit test files found");
}
if (!expected.includes("postgres-parity.test.ts")) {
  fail("postgres-parity.test.ts is required");
}

let ranFiles = 0;
let ranTests = 0;
for (const file of expected) {
  const compiled = join(compiledDir, file.replace(/\.ts$/, ".js"));
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=tap", compiled], {
    encoding: "utf8",
    env: process.env,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  process.stdout.write(output);
  if (result.status !== 0) {
    fail(`PostgreSQL test file failed: ${file}`);
  }
  const testsMatch = output.match(/^# tests (\d+)$/m);
  const skippedMatch = output.match(/^# skipped (\d+)$/m);
  const failMatch = output.match(/^# fail (\d+)$/m);
  const tests = Number(testsMatch?.[1] ?? 0);
  const skipped = Number(skippedMatch?.[1] ?? 0);
  const failed = Number(failMatch?.[1] ?? 0);
  if (tests === 0) {
    fail(`PostgreSQL test file ran zero tests: ${file}`);
  }
  if (skipped > 0) {
    fail(`PostgreSQL test file skipped tests: ${file}`);
  }
  if (failed > 0) {
    fail(`PostgreSQL test file reported failures: ${file}`);
  }
  ranFiles += 1;
  ranTests += tests;
}

if (ranFiles !== expected.length || ranTests === 0) {
  fail("Required PostgreSQL tests did not run");
}
console.log(JSON.stringify({ files: ranFiles, tests: ranTests }));
