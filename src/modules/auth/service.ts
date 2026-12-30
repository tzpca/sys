import type { DbAdapter } from "../../db/adapter.js";
import { asBool } from "../../db/adapter.js";
import { conflict, unauthorized, badRequest } from "../../errors.js";
import { addDaysIso, hashToken, newId, newSessionToken, nowIso } from "../../ids.js";
import { loadScopes } from "../../scope.js";
import { writeAudit } from "../audit/service.js";
import { assertPassword, hashPassword, verifyPassword } from "./password.js";
import { isRole, type Role } from "./rbac.js";
import { SESSION_DAYS, type AuthUser, type UserRecord } from "./types.js";

function toAuthUser(row: UserRecord, scopes: AuthUser["scopes"]): AuthUser {
  return {
    id: row.id,
    email: row.email,
    fullName: row.full_name,
    role: row.role,
    isActive: asBool(row.is_active),
    mfaEnabled: asBool(row.mfa_enabled),
    scopes,
  };
}

export async function countUsers(db: DbAdapter): Promise<number> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM users");
  return Number(row?.n ?? 0);
}

export async function bootstrapStatus(db: DbAdapter): Promise<{ needsBootstrap: boolean }> {
  return { needsBootstrap: (await countUsers(db)) === 0 };
}

async function createSession(db: DbAdapter, userId: string): Promise<string> {
  const token = newSessionToken();
  const now = nowIso();
  await db.run(
    `INSERT INTO sessions (id, user_id, token_hash, expires_at, revoked_at, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?)`,
    [newId(), userId, hashToken(token), addDaysIso(SESSION_DAYS), now, now],
  );
  return token;
}

export async function bootstrapAdmin(
  db: DbAdapter,
  input: { fullName: string; email: string; password: string },
  correlationId: string,
): Promise<{ user: AuthUser; token: string }> {
  if ((await countUsers(db)) > 0) {
    throw conflict("Bootstrap is only allowed when no users exist");
  }
  const email = input.email.trim().toLowerCase();
  if (!email.includes("@")) {
    throw badRequest("email is required");
  }
  if (!input.fullName.trim()) {
    throw badRequest("fullName is required");
  }
  const password = assertPassword(input.password);
  const passwordHash = await hashPassword(password);
  const id = newId();
  const now = nowIso();
  return db.transaction(async (tx) => {
    if ((await countUsers(tx)) > 0) {
      throw conflict("Bootstrap is only allowed when no users exist");
    }
    await tx.run(
      `INSERT INTO users (
        id, email, full_name, password_hash, role, is_active, mfa_enabled,
        mfa_secret_encrypted, mfa_recovery_codes_hash, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'owner_admin', 1, 0, NULL, NULL, ?, ?)`,
      [id, email, input.fullName.trim(), passwordHash, now, now],
    );
    const token = await createSession(tx, id);
    const user = await loadUserById(tx, id);
    await writeAudit(tx, {
      actor: user,
      action: "auth.bootstrap",
      targetType: "user",
      targetId: id,
      category: "auth",
      after: { id, email, role: "owner_admin" },
      correlationId,
    });
    return { user: user!, token };
  });
}

export async function login(
  db: DbAdapter,
  input: { email: string; password: string },
  correlationId: string,
): Promise<{ user: AuthUser; token: string }> {
  const email = input.email.trim().toLowerCase();
  const row = await db.get<UserRecord>("SELECT * FROM users WHERE email = ?", [email]);
  if (!row || !asBool(row.is_active) || !(await verifyPassword(row.password_hash, input.password))) {
    throw unauthorized("Invalid email or password");
  }
  return db.transaction(async (tx) => {
    const token = await createSession(tx, row.id);
    const user = await loadUserById(tx, row.id);
    await writeAudit(tx, {
      actor: user,
      action: "auth.login",
      targetType: "user",
      targetId: row.id,
      category: "auth",
      after: { id: row.id, email: row.email },
      correlationId,
    });
    return { user: user!, token };
  });
}

export async function logout(
  db: DbAdapter,
  token: string | null,
  actor: AuthUser | null,
  correlationId: string,
): Promise<void> {
  if (!token) {
    return;
  }
  await db.transaction(async (tx) => {
    await tx.run("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL", [
      nowIso(),
      hashToken(token),
    ]);
    if (actor) {
      await writeAudit(tx, {
        actor,
        action: "auth.logout",
        targetType: "user",
        targetId: actor.id,
        category: "auth",
        after: { id: actor.id },
        correlationId,
      });
    }
  });
}

export async function loadUserById(db: DbAdapter, id: string): Promise<AuthUser | null> {
  const row = await db.get<UserRecord>("SELECT * FROM users WHERE id = ?", [id]);
  if (!row || !isRole(row.role)) {
    return null;
  }
  return toAuthUser(row, await loadScopes(db, row.id));
}

export async function userFromSession(db: DbAdapter, token: string | null): Promise<AuthUser | null> {
  if (!token) {
    return null;
  }
  const session = await db.get<{ user_id: string; expires_at: string; revoked_at: string | null }>(
    "SELECT user_id, expires_at, revoked_at FROM sessions WHERE token_hash = ?",
    [hashToken(token)],
  );
  if (!session || session.revoked_at || session.expires_at <= nowIso()) {
    return null;
  }
  await db.run("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?", [nowIso(), hashToken(token)]);
  const user = await loadUserById(db, session.user_id);
  if (!user || !user.isActive) {
    return null;
  }
  return user;
}

export function publicUser(user: AuthUser) {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    mfaEnabled: user.mfaEnabled,
    scopes: user.scopes,
  };
}

export async function createUserRecord(
  db: DbAdapter,
  input: { email: string; fullName: string; password: string; role: Role },
): Promise<UserRecord> {
  const email = input.email.trim().toLowerCase();
  const existing = await db.get("SELECT id FROM users WHERE email = ?", [email]);
  if (existing) {
    throw conflict("A user with that email already exists");
  }
  const passwordHash = await hashPassword(assertPassword(input.password));
  const id = newId();
  const now = nowIso();
  await db.run(
    `INSERT INTO users (
      id, email, full_name, password_hash, role, is_active, mfa_enabled,
      mfa_secret_encrypted, mfa_recovery_codes_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, NULL, ?, ?)`,
    [id, email, input.fullName.trim(), passwordHash, input.role, now, now],
  );
  return (await db.get<UserRecord>("SELECT * FROM users WHERE id = ?", [id]))!;
}
