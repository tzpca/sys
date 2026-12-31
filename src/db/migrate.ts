import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { migrationsDir } from "../paths.js";
import type { DbAdapter } from "./adapter.js";

export function listMigrationFiles(dir = migrationsDir()): string[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

export async function migrate(db: DbAdapter, dir = migrationsDir()): Promise<string[]> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);
  const appliedRows = await db.all<{ id: string }>("SELECT id FROM schema_migrations");
  const applied = new Set(appliedRows.map((row) => String(row.id)));
  const ran: string[] = [];
  for (const file of listMigrationFiles(dir)) {
    if (applied.has(file)) {
      continue;
    }
    const sql = readFileSync(join(dir, file), "utf8");
    await db.transaction(async (tx) => {
      if (db.driver === "postgres") {
        await tx.exec(stripSqliteTriggers(sql));
        if (file === "0002_v2_ledger.sql") {
          await tx.exec(POSTGRES_APPEND_ONLY);
        }
      } else {
        await tx.exec(sql);
      }
      await tx.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", [
        file,
        new Date().toISOString(),
      ]);
    });
    ran.push(file);
  }
  if (db.driver === "sqlite") {
    await db.exec("PRAGMA foreign_keys = ON");
  }
  return ran;
}

function stripSqliteTriggers(sql: string): string {
  return sql.replace(/CREATE TRIGGER[\s\S]*?END;/g, "");
}

const POSTGRES_APPEND_ONLY = `
CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS journal_entries_no_update ON journal_entries;
CREATE TRIGGER journal_entries_no_update BEFORE UPDATE ON journal_entries FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS journal_entries_no_delete ON journal_entries;
CREATE TRIGGER journal_entries_no_delete BEFORE DELETE ON journal_entries FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS journal_lines_no_update ON journal_lines;
CREATE TRIGGER journal_lines_no_update BEFORE UPDATE ON journal_lines FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS journal_lines_no_delete ON journal_lines;
CREATE TRIGGER journal_lines_no_delete BEFORE DELETE ON journal_lines FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS audit_events_no_delete ON audit_events;
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
`;
