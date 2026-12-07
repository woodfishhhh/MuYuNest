import crypto from "node:crypto";
import type Database from "better-sqlite3";

export interface AuthContext {
  tokenId: string;
  user: { id: string; role: "admin" | "member"; displayName: string };
  scopes: string[];
}

interface AuthRow {
  token_id: string;
  user_id: string;
  scopes: string;
  expires_at: string | null;
  revoked_at: string | null;
  display_name: string;
  role: "admin" | "member";
  disabled_at: string | null;
}

interface AuthPrepared {
  find: Database.Statement<[string], AuthRow>;
  touch: Database.Statement<[string, string]>;
  touchedAt: Map<string, number>;
}

const TOUCH_WINDOW_MS = 60_000;
const cache = new WeakMap<Database.Database, AuthPrepared>();

function preparedFor(db: Database.Database): AuthPrepared {
  let entry = cache.get(db);
  if (!entry) {
    entry = {
      find: db.prepare<[string], AuthRow>(`
        SELECT t.id AS token_id, t.user_id, t.scopes, t.expires_at, t.revoked_at,
               u.display_name, u.role, u.disabled_at
        FROM tokens t JOIN users u ON u.id = t.user_id
        WHERE t.token_hash = ? LIMIT 1
      `),
      touch: db.prepare<[string, string]>("UPDATE tokens SET last_used_at = ? WHERE id = ?"),
      touchedAt: new Map(),
    };
    cache.set(db, entry);
  }
  return entry;
}

export const hashToken = (raw: string, secret: string) =>
  crypto.createHash("sha256").update(`${secret}:${raw}`).digest("hex");

export const hashInviteCode = (raw: string, secret: string) =>
  crypto.createHash("sha256").update(`invite:${secret}:${raw}`).digest("hex");

export function resolveAuthContext(
  db: Database.Database,
  tokenSecret: string,
  header: string | undefined,
): AuthContext | null {
  if (!header?.startsWith("Bearer ")) return null;
  const raw = header.slice(7).trim();
  if (!raw) return null;

  const prep = preparedFor(db);
  const row = prep.find.get(hashToken(raw, tokenSecret));
  const now = Date.now();
  if (!row || row.revoked_at || row.disabled_at) return null;
  if (row.expires_at && Date.parse(row.expires_at) <= now) return null;

  if (now - (prep.touchedAt.get(row.token_id) ?? 0) >= TOUCH_WINDOW_MS) {
    prep.touch.run(new Date(now).toISOString(), row.token_id);
    if (prep.touchedAt.size >= 4096) prep.touchedAt.clear();
    prep.touchedAt.set(row.token_id, now);
  }

  return {
    tokenId: row.token_id,
    user: { id: row.user_id, role: row.role, displayName: row.display_name },
    scopes: parseScopes(row.scopes),
  };
}

export const ensureScope = (ctx: AuthContext, scope: string) =>
  ctx.user.role === "admin" || ctx.scopes.includes(scope) || ctx.scopes.includes("admin");

export function parseScopes(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
