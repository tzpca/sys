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
        await tx.exec(stripSqliteTriggers(sql).replaceAll(" BLOB ", " BYTEA "));
        if (file === "0002_v2_ledger.sql") {
          await tx.exec(POSTGRES_APPEND_ONLY);
        }
        if (file === "0003_v2_atlas.sql") {
          await tx.exec(POSTGRES_ATLAS_APPEND_ONLY);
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

const POSTGRES_ATLAS_APPEND_ONLY = `
CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table';
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION atlas_version_close_only()
RETURNS trigger AS $$
BEGIN
  IF OLD.effective_to IS NULL AND NEW.effective_to IS NOT NULL
     AND NEW.id = OLD.id
     AND NEW.effective_from = OLD.effective_from
     AND NEW.version_number = OLD.version_number THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'append-only table';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS asset_spatial_versions_no_delete ON asset_spatial_versions;
CREATE TRIGGER asset_spatial_versions_no_delete BEFORE DELETE ON asset_spatial_versions FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS asset_spatial_versions_update_guard ON asset_spatial_versions;
CREATE TRIGGER asset_spatial_versions_update_guard BEFORE UPDATE ON asset_spatial_versions FOR EACH ROW EXECUTE PROCEDURE atlas_version_close_only();
DROP TRIGGER IF EXISTS space_spatial_versions_no_delete ON space_spatial_versions;
CREATE TRIGGER space_spatial_versions_no_delete BEFORE DELETE ON space_spatial_versions FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS space_spatial_versions_update_guard ON space_spatial_versions;
CREATE TRIGGER space_spatial_versions_update_guard BEFORE UPDATE ON space_spatial_versions FOR EACH ROW EXECUTE PROCEDURE atlas_version_close_only();
DROP TRIGGER IF EXISTS space_operations_no_update ON space_operations;
CREATE TRIGGER space_operations_no_update BEFORE UPDATE ON space_operations FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS space_operations_no_delete ON space_operations;
CREATE TRIGGER space_operations_no_delete BEFORE DELETE ON space_operations FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS space_lineage_no_update ON space_lineage;
CREATE TRIGGER space_lineage_no_update BEFORE UPDATE ON space_lineage FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS space_lineage_no_delete ON space_lineage;
CREATE TRIGGER space_lineage_no_delete BEFORE DELETE ON space_lineage FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS space_lineage_continuity_no_update ON space_lineage_continuity;
CREATE TRIGGER space_lineage_continuity_no_update BEFORE UPDATE ON space_lineage_continuity FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS space_lineage_continuity_no_delete ON space_lineage_continuity;
CREATE TRIGGER space_lineage_continuity_no_delete BEFORE DELETE ON space_lineage_continuity FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS agreement_space_footprints_no_update ON agreement_space_footprints;
CREATE TRIGGER agreement_space_footprints_no_update BEFORE UPDATE ON agreement_space_footprints FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS agreement_space_footprints_no_delete ON agreement_space_footprints;
CREATE TRIGGER agreement_space_footprints_no_delete BEFORE DELETE ON agreement_space_footprints FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS floorplans_no_delete ON floorplans;
CREATE TRIGGER floorplans_no_delete BEFORE DELETE ON floorplans FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS floorplan_versions_no_update ON floorplan_versions;
CREATE TRIGGER floorplan_versions_no_update BEFORE UPDATE ON floorplan_versions FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
DROP TRIGGER IF EXISTS floorplan_versions_no_delete ON floorplan_versions;
CREATE TRIGGER floorplan_versions_no_delete BEFORE DELETE ON floorplan_versions FOR EACH ROW EXECUTE PROCEDURE prevent_append_only_mutation();
`;
