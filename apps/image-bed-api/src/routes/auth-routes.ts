import type { InviteRecord, MeResponse, RegisterRequest, TokenScope } from "@woodfish-nest/shared";
import { Hono } from "hono";
import { nanoid } from "nanoid";

import { hashInviteCode, hashToken } from "../auth.js";
import { getAuth, jsonError, makeAudit, readJson, requireAuth, type AppBindings } from "../http.js";

export function createAuthRoutes() {
  const routes = new Hono<AppBindings>();

  routes.get("/api/health", (c) =>
    c.json({
      db: c.get("repo").get("SELECT 1") ? "ok" : "down",
      requestId: c.get("requestId"),
      revision: process.env.MUYU_RELEASE_SHA ?? null,
      service: "ok",
    }),
  );

  routes.get("/api/me", requireAuth(), (c) => {
    const auth = getAuth(c);
    const profile = c
      .get("repo")
      .get<MeResponse>(
        "SELECT id, email, display_name AS displayName, role, created_at AS createdAt, disabled_at AS disabledAt FROM users WHERE id = ? LIMIT 1",
        auth.user.id,
      );
    return profile
      ? c.json({ ...profile, scopes: auth.scopes })
      : jsonError(c, 401, "AUTH_INVALID_TOKEN", "Missing or invalid bearer token.");
  });

  routes.post("/api/register", async (c) => {
    const body = await readJson<RegisterRequest>(c);
    if (!body) return jsonError(c, 400, "VALIDATION_FAILED", "Invalid JSON body.");

    const inviteCode = typeof body.inviteCode === "string" ? body.inviteCode.trim() : "";
    const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
    const email = typeof body.email === "string" && body.email.trim() ? body.email.trim() : null;
    if (inviteCode.length < 12)
      return jsonError(c, 400, "INVITE_INVALID", "Invite code is invalid.");
    if (displayName.length < 2 || displayName.length > 80) {
      return jsonError(c, 400, "VALIDATION_FAILED", "Display name must be 2-80 characters.");
    }

    const repo = c.get("repo");
    const env = c.get("env");
    const invite = repo.get<InviteRecord>(
      "SELECT id, max_uses AS maxUses, used_count AS usedCount, expires_at AS expiresAt, disabled_at AS disabledAt FROM invites WHERE code_hash = ? LIMIT 1",
      hashInviteCode(inviteCode, env.tokenSecret),
    );
    if (!invite) return jsonError(c, 400, "INVITE_INVALID", "Invite code is invalid.");
    if (invite.disabledAt) return jsonError(c, 400, "INVITE_DISABLED", "Invite is disabled.");
    if (invite.expiresAt && Date.parse(invite.expiresAt) <= Date.now()) {
      return jsonError(c, 400, "INVITE_EXPIRED", "Invite has expired.");
    }
    if (invite.usedCount >= invite.maxUses) {
      return jsonError(c, 400, "INVITE_EXHAUSTED", "Invite has no remaining uses.");
    }

    const userId = `user_${nanoid(10)}`;
    const tokenId = `tok_${nanoid(10)}`;
    const token = `muyu_${nanoid(24)}`;
    const now = new Date().toISOString();
    const scopes: TokenScope[] = ["upload", "images:read", "images:delete"];

    const ok = repo.tx(() => {
      if (
        repo.run(
          "UPDATE invites SET used_count = used_count + 1 WHERE id = ? AND used_count < max_uses",
          invite.id,
        ).changes !== 1
      ) {
        return false;
      }
      repo.run(
        "INSERT INTO users (id, email, display_name, role, created_at) VALUES (?, ?, ?, 'member', ?)",
        userId,
        email,
        displayName,
        now,
      );
      repo.run(
        "INSERT INTO tokens (id, user_id, name, token_hash, scopes, created_at) VALUES (?, ?, 'member-default', ?, ?, ?)",
        tokenId,
        userId,
        hashToken(token, env.tokenSecret),
        JSON.stringify(scopes),
        now,
      );
      repo.writeAudit(
        makeAudit(
          c,
          "auth.register",
          "user",
          userId,
          { inviteId: invite.id },
          { actorUserId: userId, tokenId },
        ),
      );
      return true;
    });
    if (!ok) return jsonError(c, 400, "INVITE_EXHAUSTED", "Invite has no remaining uses.");

    return c.json(
      {
        token,
        tokenId,
        user: { id: userId, email, displayName, role: "member", createdAt: now, disabledAt: null },
      },
      201,
    );
  });

  return routes;
}
