import type Database from "better-sqlite3";
import type { ApiErrorCode, TokenScope } from "@woodfish-nest/shared";
import type { Context, MiddlewareHandler } from "hono";
import type pino from "pino";

import { ensureScope, resolveAuthContext, type AuthContext } from "./auth.js";
import type { AppEnv } from "./env.js";
import type { InMemoryRateLimiter } from "./rate-limit.js";
import { isTokenScope, type AuditInput, type ImageBedRepo } from "./repo.js";
import type { KeyedAsyncLock } from "./storage.js";

export type HttpStatus = 400 | 401 | 403 | 404 | 413 | 415 | 429 | 500;

export type AppBindings = {
  Variables: {
    auth: AuthContext | null;
    contentLock: KeyedAsyncLock;
    db: Database.Database;
    env: AppEnv;
    logger: pino.Logger;
    repo: ImageBedRepo;
    requestId: string;
  };
};

export type AppContext = Context<AppBindings>;

export class KnownApiError extends Error {
  constructor(
    public readonly status: HttpStatus,
    public readonly code: ApiErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const jsonError = (c: AppContext, status: HttpStatus, code: ApiErrorCode, message: string) =>
  c.json({ error: { code, message, requestId: c.get("requestId") } }, status);

export function requireAuth(scope?: TokenScope | "admin-only"): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const auth = resolveAuthContext(
      c.get("db"),
      c.get("env").tokenSecret,
      c.req.header("authorization"),
    );
    c.set("auth", auth);
    if (!auth) return jsonError(c, 401, "AUTH_INVALID_TOKEN", "Missing or invalid bearer token.");
    if (scope === "admin-only" && (auth.user.role !== "admin" || !ensureScope(auth, "admin"))) {
      return jsonError(c, 403, "AUTH_FORBIDDEN", "Forbidden.");
    }
    if (scope && scope !== "admin-only" && !ensureScope(auth, scope)) {
      return jsonError(c, 403, "TOKEN_SCOPE_DENIED", `Token scope does not allow ${scope}.`);
    }
    await next();
  };
}

export function rateLimitMiddleware(
  limiter: InMemoryRateLimiter,
  bucket: string,
  getMax: (env: AppEnv) => number,
): MiddlewareHandler<AppBindings> {
  return async (c, next) => {
    const env = c.get("env");
    const max = getMax(env);
    const ip = clientIp(c) ?? "unknown";
    const res = limiter.check(`${bucket}:${ip}`, { max, windowMs: env.rateLimitWindowMs });
    c.header("x-ratelimit-limit", String(max));
    c.header("x-ratelimit-remaining", String(res.remaining));
    c.header("x-ratelimit-reset", String(res.resetAt));
    if (!res.allowed) {
      c.header("retry-after", String(Math.max(Math.ceil((res.resetAt - Date.now()) / 1000), 1)));
      return jsonError(c, 429, "RATE_LIMITED", "Too many requests. Please retry later.");
    }
    await next();
  };
}

export function getAuth(c: AppContext): AuthContext {
  const auth = c.get("auth");
  if (!auth) throw new KnownApiError(401, "AUTH_INVALID_TOKEN", "Missing or invalid bearer token.");
  return auth;
}

export const clientIp = (c: AppContext) =>
  c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? c.req.header("x-real-ip") ?? null;

export function makeAudit(
  c: AppContext,
  action: string,
  targetType: string,
  targetId: string,
  metadata: Record<string, unknown> | null = null,
  override?: { actorUserId?: string | null; tokenId?: string | null },
): AuditInput {
  const auth = c.get("auth");
  return {
    action,
    actorUserId:
      override?.actorUserId !== undefined ? override.actorUserId : (auth?.user.id ?? null),
    tokenId: override?.tokenId !== undefined ? override.tokenId : (auth?.tokenId ?? null),
    targetId,
    targetType,
    metadata,
    ip: clientIp(c),
    userAgent: c.req.header("user-agent") ?? null,
  };
}

export async function readJson<T>(c: AppContext): Promise<Partial<T> | null> {
  try {
    const parsed = await c.req.json();
    return parsed && typeof parsed === "object" ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

export function parseBoundedInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.min(Math.max(Math.trunc(parsed), min), max) : fallback;
}

export function parseOptionalIsoDate(input: unknown) {
  if (input === undefined || input === null || input === "") return null;
  if (typeof input !== "string" || !input.trim()) return null;
  const ts = Date.parse(input.trim());
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

export function normalizeScopes(raw: unknown): TokenScope[] | null {
  if (!Array.isArray(raw)) return null;
  const scopes = raw
    .filter((x): x is string => typeof x === "string")
    .map((x) => x.trim())
    .filter((x): x is TokenScope => isTokenScope(x));
  return [...new Set(scopes)];
}

export function normalizeTags(raw: unknown): string[] {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  return [
    ...new Set(
      list
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim().toLowerCase().slice(0, 32))
        .filter(Boolean),
    ),
  ].slice(0, 12);
}
