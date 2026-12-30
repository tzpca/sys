import type { Role } from "./rbac.js";

export interface UserRecord {
  id: string;
  email: string;
  full_name: string;
  password_hash: string;
  role: Role;
  is_active: number;
  mfa_enabled: number;
  mfa_secret_encrypted: string | null;
  mfa_recovery_codes_hash: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScopeSet {
  holdingEntityIds: string[];
  directHoldingEntityIds: string[];
  portfolioIds: string[];
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  mfaEnabled: boolean;
  scopes: ScopeSet;
}

export const SESSION_COOKIE = "sys_session";
export const SESSION_DAYS = 7;
