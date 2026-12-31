import type { DbAdapter } from "../../db/adapter.js";
import { newId, nowIso } from "../../ids.js";
import { hashPassword } from "../../modules/auth/password.js";
import type { Role } from "../../modules/auth/rbac.js";

export async function insertUser(
  db: DbAdapter,
  email: string,
  fullName: string,
  role: Role,
  password: string,
): Promise<string> {
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO users (
      id, email, full_name, password_hash, role, is_active, mfa_enabled,
      mfa_secret_encrypted, mfa_recovery_codes_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, NULL, ?, ?)`,
    [id, email, fullName, await hashPassword(password), role, now, now],
  );
  return id;
}
