import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";

function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close((error) => (error ? reject(error) : resolve(port)));
    });
    server.on("error", reject);
  });
}

function run(command, args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: "inherit", env: { ...process.env, ...env } });
    child.on("exit", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} ${args.join(" ")} exited with ${code}`));
      }
    });
  });
}

async function waitForHealth(port) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1/health`);
      if (response.ok) {
        return;
      }
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error("Server did not become healthy");
}

const dbPath = join(mkdtempSync(join(tmpdir(), "sys-e2e-")), "sys-v2.sqlite");
const port = await freePort();
const env = {
  SYS_DB_PATH: dbPath,
  SYS_HOST: "127.0.0.1",
  SYS_PORT: String(port),
  SYS_VAULT_DIR: mkdtempSync(join(tmpdir(), "sys-e2e-vault-")),
  SYS_VAULT_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  SYS_OCR_ADAPTER: process.env.SYS_OCR_ADAPTER ?? "fixture",
};

await run(process.execPath, ["dist/src/scripts/seed.js"], env);

const server = spawn(process.execPath, ["dist/src/server.js"], {
  stdio: "inherit",
  env: { ...process.env, ...env },
});

try {
  await waitForHealth(port);
  await run(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["playwright", "test", "--pass-with-no-tests"],
    { SYS_E2E_BASE_URL: `http://127.0.0.1:${port}` },
  );
} finally {
  server.kill("SIGTERM");
}
