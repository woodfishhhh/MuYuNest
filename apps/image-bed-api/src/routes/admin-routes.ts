import type {
  CreateInviteRequest,
  CreateTokenRequest,
  InviteRecord,
  TokenScope,
  UserRecord,
} from "@woodfish-nest/shared";
import { Hono } from "hono";
import { nanoid } from "nanoid";

import { ensureScope, hashInviteCode, hashToken } from "../auth.js";
import {
  getAuth,
  jsonError,
  makeAudit,
  normalizeScopes,
  parseBoundedInt,
  parseOptionalIsoDate,
  readJson,
  requireAuth,
  type AppBindings,
} from "../http.js";

const PRIVILEGED = new Set<TokenScope>(["tokens:manage", "invites:manage", "admin"]);

export function createAdminRoutes() {
  const routes = new Hono<AppBindings>();

  routes.get("/api/tokens", requireAuth("tokens:manage"), (c) =>
    c.json({ items: c.get("repo").listTokens(getAuth(c).user.id) }),
  );

  routes.post("/api/tokens", requireAuth("tokens:manage"), async (c) => {
    const auth = getAuth(c);
    const body = await readJson<CreateTokenRequest>(c);
    if (!body) return jsonError(c, 400, "VALIDATION_FAILED", "Invalid JSON body.");
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 2 || name.length > 80) {
      return jsonError(c, 400, "VALIDATION_FAILED", "Token name must be 2-80 characters.");
    }
    const scopes = normalizeScopes(body.scopes);
    if (!scopes?.length) return jsonError(c, 400, "VALIDATION_FAILED", "Token scopes are invalid.");
    if (
      !(auth.user.role === "admin" && ensureScope(auth, "admin")) &&
      scopes.some((s) => PRIVILEGED.has(s))
    ) {
      return jsonError(
        c,
        403,
        "AUTH_FORBIDDEN",
        "Token cannot include privileged scopes without admin scope.",
      );
    }
    const expiresAt = parseOptionalIsoDate(body.expiresAt);
    if (body.expiresAt !== undefined && body.expiresAt !== null && !expiresAt) {
      return jsonError(c, 400, "VALIDATION_FAILED", "expiresAt must be an ISO datetime string.");
    }

    const id = `tok_${nanoid(10)}`;
    const token = `muyu_${nanoid(24)}`;
    const createdAt = new Date().toISOString();
    const repo = c.get("repo");
    repo.run(
      "INSERT INTO tokens (id, user_id, name, token_hash, scopes, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      id,
      auth.user.id,
      name,
      hashToken(token, c.get("env").tokenSecret),
      JSON.stringify(scopes),
      createdAt,
      expiresAt,
    );
    repo.writeAudit(makeAudit(c, "token.create", "token", id, { name, scopes }));
    return c.json(
      {
        token,
        record: {
          id,
          userId: auth.user.id,
          name,
          scopes,
          createdAt,
          lastUsedAt: null,
          expiresAt,
          revokedAt: null,
        },
      },
      201,
    );
  });

  routes.post("/api/tokens/:id/revoke", requireAuth("tokens:manage"), (c) => {
    const auth = getAuth(c);
    const repo = c.get("repo");
    const id = c.req.param("id");
    const row = repo.get<{ id: string; user_id: string; revoked_at: string | null }>(
      "SELECT id, user_id, revoked_at FROM tokens WHERE id = ? LIMIT 1",
      id,
    );
    if (!row) return jsonError(c, 404, "TOKEN_NOT_FOUND", "Token not found.");
    const isFullAdmin = auth.user.role === "admin" && ensureScope(auth, "admin");
    if (!isFullAdmin && row.user_id !== auth.user.id) {
      return jsonError(c, 403, "AUTH_FORBIDDEN", "Forbidden.");
    }
    const revokedAt = row.revoked_at ?? new Date().toISOString();
    if (!row.revoked_at) {
      repo.run("UPDATE tokens SET revoked_at = ? WHERE id = ?", revokedAt, id);
      repo.writeAudit(makeAudit(c, "token.revoke", "token", id));
    }
    return c.json({ id, revokedAt, ok: true });
  });

  routes.get("/api/invites", requireAuth("invites:manage"), (c) =>
    c.json({
      items: c
        .get("repo")
        .all<InviteRecord>(
          "SELECT id, created_by_user_id AS createdByUserId, max_uses AS maxUses, used_count AS usedCount, expires_at AS expiresAt, disabled_at AS disabledAt, created_at AS createdAt FROM invites ORDER BY created_at DESC",
        ),
    }),
  );

  routes.post("/api/invites", requireAuth("invites:manage"), async (c) => {
    const auth = getAuth(c);
    const body = await readJson<CreateInviteRequest>(c);
    if (!body) return jsonError(c, 400, "VALIDATION_FAILED", "Invalid JSON body.");
    const maxUses = Number(body.maxUses);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 10_000) {
      return jsonError(
        c,
        400,
        "VALIDATION_FAILED",
        "maxUses must be an integer in range 1..10000.",
      );
    }
    const expiresAt = parseOptionalIsoDate(body.expiresAt);
    if (body.expiresAt !== undefined && body.expiresAt !== null && !expiresAt) {
      return jsonError(c, 400, "VALIDATION_FAILED", "expiresAt must be an ISO datetime string.");
    }

    const inviteCode = `muyi_${nanoid(20)}`;
    const id = `inv_${nanoid(10)}`;
    const createdAt = new Date().toISOString();
    const repo = c.get("repo");
    repo.run(
      "INSERT INTO invites (id, code_hash, created_by_user_id, max_uses, used_count, expires_at, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)",
      id,
      hashInviteCode(inviteCode, c.get("env").tokenSecret),
      auth.user.id,
      maxUses,
      expiresAt,
      createdAt,
    );
    repo.writeAudit(makeAudit(c, "invite.create", "invite", id, { maxUses, expiresAt }));
    return c.json(
      {
        inviteCode,
        record: {
          id,
          createdByUserId: auth.user.id,
          maxUses,
          usedCount: 0,
          expiresAt,
          disabledAt: null,
          createdAt,
        },
      },
      201,
    );
  });

  routes.post("/api/invites/:id/disable", requireAuth("invites:manage"), (c) => {
    const repo = c.get("repo");
    const id = c.req.param("id");
    const row = repo.get<{ id: string; disabled_at: string | null }>(
      "SELECT id, disabled_at FROM invites WHERE id = ? LIMIT 1",
      id,
    );
    if (!row) return jsonError(c, 404, "INVITE_INVALID", "Invite not found.");
    const disabledAt = row.disabled_at ?? new Date().toISOString();
    if (!row.disabled_at) {
      repo.run("UPDATE invites SET disabled_at = ? WHERE id = ?", disabledAt, id);
      repo.writeAudit(makeAudit(c, "invite.disable", "invite", id));
    }
    return c.json({ id, disabledAt, ok: true });
  });

  routes.get("/api/users", requireAuth("admin-only"), (c) =>
    c.json({
      items: c.get("repo").all<UserRecord>(`
        SELECT u.id, u.email, u.display_name AS displayName, u.role, u.created_at AS createdAt, u.disabled_at AS disabledAt,
          (SELECT COUNT(*) FROM tokens t WHERE t.user_id = u.id) AS tokenCount,
          (SELECT COUNT(*) FROM images i WHERE i.owner_user_id = u.id AND i.deleted_at IS NULL) AS imageCount
        FROM users u ORDER BY u.created_at DESC
      `),
    }),
  );

  routes.post("/api/users/:id/disable", requireAuth("admin-only"), (c) => {
    const auth = getAuth(c);
    const repo = c.get("repo");
    const id = c.req.param("id");
    if (id === auth.user.id) {
      return jsonError(c, 403, "AUTH_FORBIDDEN", "Cannot disable your own account.");
    }
    const row = repo.get<{ id: string; role: "admin" | "member"; disabled_at: string | null }>(
      "SELECT id, role, disabled_at FROM users WHERE id = ? LIMIT 1",
      id,
    );
    if (!row) return jsonError(c, 404, "USER_NOT_FOUND", "User not found.");
    if (row.role === "admin") {
      return jsonError(c, 403, "AUTH_FORBIDDEN", "Cannot disable an admin account.");
    }
    const disabledAt = row.disabled_at ?? new Date().toISOString();
    if (!row.disabled_at) {
      repo.tx(() => {
        repo.run("UPDATE users SET disabled_at = ? WHERE id = ?", disabledAt, id);
        repo.run(
          "UPDATE tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
          disabledAt,
          id,
        );
        repo.writeAudit(makeAudit(c, "user.disable", "user", id));
      });
    }
    return c.json({ id, disabledAt, ok: true });
  });

  routes.get("/api/audit-logs", requireAuth("admin-only"), (c) =>
    c.json(
      c
        .get("repo")
        .listAuditLogs(parseBoundedInt(c.req.query("limit"), 100, 1, 500), c.req.query("cursor")),
    ),
  );

  return routes;
}
