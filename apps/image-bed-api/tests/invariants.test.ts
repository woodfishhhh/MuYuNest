import crypto from "node:crypto";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import fc from "fast-check";
import pino from "pino";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";

import { createApp } from "../src/app";
import { hashToken } from "../src/auth";
import { createDatabaseContext } from "../src/db";
import type { AppEnv } from "../src/env";
import { resolveUnderRoot } from "../src/storage";

interface Fixture {
  cleanup: () => Promise<void>;
  db: Awaited<ReturnType<typeof createDatabaseContext>>["db"];
  env: AppEnv;
  request: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

async function createFixture(): Promise<Fixture> {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "muyu-inv-"));
  const env: AppEnv = {
    imageRoot: path.join(tempRoot, "images"),
    maxUploadBytes: 10 * 1024 * 1024,
    nodeEnv: "test",
    port: 3901,
    rateLimitRegisterMax: 10_000,
    rateLimitUploadMax: 10_000,
    rateLimitWindowMs: 60_000,
    publicBaseUrl: "https://img.woodfish.site",
    sharpConcurrency: 2,
    sqlitePath: path.join(tempRoot, "muyu.sqlite"),
    tokenSecret: "invariants-test-secret-key-at-least-16",
    webpQuality: 80,
  };
  const dbContext = await createDatabaseContext(env);
  const app = createApp({ db: dbContext.db, env, logger: pino({ level: "silent" }) });
  return {
    cleanup: async () => {
      dbContext.close();
      await rm(tempRoot, { force: true, recursive: true });
    },
    db: dbContext.db,
    env,
    request: (input, init) => app.request(input, init),
  };
}

function seedUser(
  fixture: Fixture,
  role: "admin" | "member",
  scopes: string[],
): { raw: string; userId: string } {
  const userId = `user_${crypto.randomBytes(5).toString("hex")}`;
  const raw = `muyu_${crypto.randomBytes(12).toString("hex")}`;
  const now = new Date().toISOString();
  fixture.db
    .prepare(
      "INSERT INTO users (id, email, display_name, role, created_at) VALUES (?, NULL, ?, ?, ?)",
    )
    .run(userId, `u-${userId}`, role, now);
  fixture.db
    .prepare(
      "INSERT INTO tokens (id, user_id, name, token_hash, scopes, created_at) VALUES (?, ?, 'test', ?, ?, ?)",
    )
    .run(
      `tok_${crypto.randomBytes(5).toString("hex")}`,
      userId,
      hashToken(raw, fixture.env.tokenSecret),
      JSON.stringify(scopes),
      now,
    );
  return { raw, userId };
}

async function makeColorPng(hex: string) {
  const bytes = await sharp({
    create: { width: 48, height: 32, channels: 3, background: hex },
  })
    .png()
    .toBuffer();
  const hash = crypto.createHash("sha256").update(bytes).digest("hex");
  return { bytes, hash };
}

async function listDiskFiles(root: string): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string) {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        out.push(path.relative(root, full).replace(/\\/g, "/"));
      }
    }
  }
  await walk(root);
  return out.sort();
}

async function assertStorageInvariants(fixture: Fixture) {
  const variantRows = fixture.db
    .prepare("SELECT DISTINCT relative_path FROM image_variants")
    .all() as Array<{ relative_path: string }>;
  const dbPaths = variantRows.map((r) => r.relative_path).sort();
  const diskPaths = await listDiskFiles(fixture.env.imageRoot);

  // I1a: Every DB variant path exists on disk (zero dangling references).
  for (const rel of dbPaths) {
    const abs = resolveUnderRoot(fixture.env.imageRoot, rel);
    expect((await stat(abs)).isFile()).toBe(true);
  }
  // I1b: Every physical file on disk is referenced by DB (zero orphan leaks).
  expect(diskPaths).toEqual(dbPaths);
}

async function uploadBytes(
  fixture: Fixture,
  token: string,
  bytes: Buffer,
  name: string,
  extra: { isPublic?: boolean; tags?: string } = {},
) {
  const form = new FormData();
  form.set("file", new File([bytes], name, { type: "image/png" }));
  form.set("source", "web");
  if (extra.isPublic) form.set("isPublic", "true");
  if (extra.tags) form.set("tags", extra.tags);
  return fixture.request("http://local/api/upload", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
}

describe("image-bed-api property tests & invariants", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("PBT I2: resolveUnderRoot never escapes root under arbitrary adversarial paths", () => {
    const root = path.resolve(os.tmpdir(), "muyu-sandbox-root");
    const normalizedRoot = path.resolve(root);
    const prefix = normalizedRoot.endsWith(path.sep)
      ? normalizedRoot
      : `${normalizedRoot}${path.sep}`;

    const adversarialArb = fc.oneof(
      fc.constantFrom(
        "",
        " ",
        ".",
        "..",
        "../secret.png",
        "..\\secret.png",
        "a/../../secret.png",
        "a\\..\\..\\secret.png",
        "../muyu-sandbox-root-evil/a.png",
        "%2e%2e/secret.png",
        "%252e%252e%252fsecret.png",
        "original/%2e%2e/%2e%2e/etc/passwd",
        "/etc/passwd",
        "\\Windows\\System32\\cmd.exe",
        "C:\\Windows\\win.ini",
        "C:relative.png",
        "\\\\server\\share\\evil.png",
        "//server/share/evil.png",
        "original/2026/a.png\0.jpg",
        "original/2026/a.png%00.jpg",
        "original/2026/a.png:Zone.Identifier",
      ),
      fc
        .array(fc.constantFrom("..", ".", "a", "b", "%2e%2e", "\\", "/", "\0", "C:", "file.png"), {
          minLength: 1,
          maxLength: 8,
        })
        .map((parts) => parts.join("")),
      fc.string({ minLength: 0, maxLength: 64 }),
    );

    fc.assert(
      fc.property(adversarialArb, (candidate) => {
        let resolved: string;
        try {
          resolved = resolveUnderRoot(root, candidate);
        } catch (error) {
          expect((error as Error).message).toBe("UPLOAD_INVALID_PATH");
          return;
        }

        // Strict containment postcondition whenever resolveUnderRoot accepts a path:
        expect(resolved.startsWith(prefix)).toBe(true);
        expect(resolved).not.toBe(normalizedRoot);
        expect(/[\u0000-\u001f]/.test(resolved)).toBe(false);
        const rel = path.relative(normalizedRoot, resolved);
        expect(rel.length).toBeGreaterThan(0);
        expect(path.isAbsolute(rel)).toBe(false);
        expect(rel.split(/[\\/]+/).every((seg) => seg !== "" && seg !== "." && seg !== "..")).toBe(
          true,
        );
      }),
      { numRuns: 600 },
    );

    // Every explicit traversal / injection vector MUST throw:
    const mustThrow = [
      "",
      ".",
      "..",
      "../escape.png",
      "a/../../escape.png",
      "a\\..\\..\\escape.png",
      "%2e%2e/escape.png",
      "%252e%252e/escape.png",
      "/etc/passwd",
      "\\etc\\passwd",
      "C:\\Windows\\win.ini",
      "\\\\unc\\share\\a.png",
      "//unc/share/a.png",
      "a/b.png\0.txt",
      "a/b.png%00.txt",
      "a/b.png:stream",
    ];
    for (const bad of mustThrow) {
      expect(
        () => resolveUnderRoot(root, bad),
        `expected throw for ${JSON.stringify(bad)}`,
      ).toThrow("UPLOAD_INVALID_PATH");
    }

    // Valid content-addressed storage paths MUST succeed:
    fc.assert(
      fc.property(
        fc.constantFrom("original", "webp", "thumbs"),
        fc.integer({ min: 2020, max: 2035 }),
        fc.integer({ min: 1, max: 12 }),
        fc.stringMatching(/^[a-f0-9]{64}$/),
        fc.constantFrom("png", "jpg", "webp", "gif"),
        (kind, year, month, hash, ext) => {
          const rel = `${kind}/${year}/${String(month).padStart(2, "0")}/${hash}.${ext}`;
          const out = resolveUnderRoot(root, rel);
          expect(out.startsWith(prefix)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("PBT I1: randomized upload/precheck/soft-delete/restore/hard-delete sequences preserve storage & refcount invariants", async () => {
    const payloads = await Promise.all([
      makeColorPng("#22aaff"),
      makeColorPng("#ff5588"),
      makeColorPng("#33cc66"),
    ]);

    type Op =
      | { kind: "upload"; payloadIdx: number; isPublic: boolean }
      | { kind: "precheck"; payloadIdx: number; isPublic: boolean }
      | { kind: "softDelete"; pick: number }
      | { kind: "restore"; pick: number }
      | { kind: "hardDelete"; pick: number };

    const opArb: fc.Arbitrary<Op> = fc.oneof(
      fc.record({
        kind: fc.constant("upload" as const),
        payloadIdx: fc.integer({ min: 0, max: 2 }),
        isPublic: fc.boolean(),
      }),
      fc.record({
        kind: fc.constant("precheck" as const),
        payloadIdx: fc.integer({ min: 0, max: 2 }),
        isPublic: fc.boolean(),
      }),
      fc.record({ kind: fc.constant("softDelete" as const), pick: fc.nat(20) }),
      fc.record({ kind: fc.constant("restore" as const), pick: fc.nat(20) }),
      fc.record({ kind: fc.constant("hardDelete" as const), pick: fc.nat(20) }),
    );

    await fc.assert(
      fc.asyncProperty(fc.array(opArb, { minLength: 8, maxLength: 20 }), async (ops) => {
        const fixture = await createFixture();
        try {
          const owner = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
          const model = new Map<string, { hash: string; deleted: boolean; isPublic: boolean }>();

          for (const op of ops) {
            if (op.kind === "upload") {
              const p = payloads[op.payloadIdx];
              const res = await uploadBytes(fixture, owner.raw, p.bytes, `p-${op.payloadIdx}.png`, {
                isPublic: op.isPublic,
              });
              expect(res.status).toBe(201);
              const body = (await res.json()) as { id: string; hash: string };
              expect(body.hash).toBe(p.hash);
              model.set(body.id, { hash: p.hash, deleted: false, isPublic: op.isPublic });
            } else if (op.kind === "precheck") {
              const p = payloads[op.payloadIdx];
              const expectHit = [...model.values()].some((m) => !m.deleted && m.hash === p.hash);
              const res = await fixture.request("http://local/api/upload/precheck", {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${owner.raw}`,
                  "content-type": "application/json",
                },
                body: JSON.stringify({
                  hash: p.hash,
                  displayName: `instant-${op.payloadIdx}.png`,
                  isPublic: op.isPublic,
                }),
              });
              const body = (await res.json()) as { matched: boolean; image?: { id: string } };
              expect(body.matched).toBe(expectHit);
              if (expectHit) {
                expect(res.status).toBe(201);
                model.set(body.image!.id, { hash: p.hash, deleted: false, isPublic: op.isPublic });
              } else {
                expect(res.status).toBe(200);
              }
            } else if (op.kind === "softDelete") {
              const active = [...model.entries()].filter(([, m]) => !m.deleted);
              if (active.length === 0) continue;
              const [id, entry] = active[op.pick % active.length];
              const res = await fixture.request(`http://local/api/images/${id}`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${owner.raw}` },
              });
              expect(res.status).toBe(200);
              entry.deleted = true;
            } else if (op.kind === "restore") {
              const deleted = [...model.entries()].filter(([, m]) => m.deleted);
              if (deleted.length === 0) continue;
              const [id, entry] = deleted[op.pick % deleted.length];
              const res = await fixture.request(`http://local/api/images/${id}/restore`, {
                method: "POST",
                headers: { Authorization: `Bearer ${owner.raw}` },
              });
              expect(res.status).toBe(200);
              entry.deleted = false;
            } else if (op.kind === "hardDelete") {
              const all = [...model.entries()];
              if (all.length === 0) continue;
              const [id] = all[op.pick % all.length];
              const res = await fixture.request(`http://local/api/images/${id}?hard=true`, {
                method: "DELETE",
                headers: { Authorization: `Bearer ${owner.raw}` },
              });
              expect(res.status).toBe(200);
              model.delete(id);
            }
          }

          await assertStorageInvariants(fixture);

          // Gallery matches exact active public subset from model:
          const galRes = await fixture.request("http://local/api/gallery?limit=60");
          expect(galRes.status).toBe(200);
          const gal = (await galRes.json()) as { items: Array<{ id: string }> };
          const expectedPublicIds = [...model.entries()]
            .filter(([, m]) => !m.deleted && m.isPublic)
            .map(([id]) => id)
            .sort();
          expect(gal.items.map((i) => i.id).sort()).toEqual(expectedPublicIds);
        } finally {
          await fixture.cleanup();
        }
      }),
      { numRuns: 15 },
    );
  });

  it("I1 Counterexample Fix: hard-deleting image A preserves physical files still referenced by image B", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const userA = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
    const userB = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
    const { bytes, hash } = await makeColorPng("#ff9900");

    const upA = await uploadBytes(fixture, userA.raw, bytes, "a.png");
    expect(upA.status).toBe(201);
    const imgA = (await upA.json()) as { id: string; url: string };

    // User B submits real image bytes -> physical file dedup safely reuses stored files
    const upB = await uploadBytes(fixture, userB.raw, bytes, "b.png");
    expect(upB.status).toBe(201);
    const upBBody = (await upB.json()) as { id: string; instant: boolean; hash: string };
    expect(upBBody.hash).toBe(hash);
    expect(upBBody.instant).toBe(true);
    const imgBId = upBBody.id;

    // Hard-delete A: physical files MUST remain intact because B still references them!
    const delA = await fixture.request(`http://local/api/images/${imgA.id}?hard=true`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userA.raw}` },
    });
    expect(delA.status).toBe(200);
    const delABody = (await delA.json()) as { purged: boolean; removedFiles: number };
    expect(delABody.purged).toBe(true);
    expect(delABody.removedFiles).toBe(0);
    await assertStorageInvariants(fixture);

    // Hard-delete B: now refcount hits 0, physical files MUST be removed (zero orphan leak)!
    const delB = await fixture.request(`http://local/api/images/${imgBId}?hard=true`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userB.raw}` },
    });
    expect(delB.status).toBe(200);
    const delBBody = (await delB.json()) as { purged: boolean; removedFiles: number };
    expect(delBBody.removedFiles).toBe(3);
    await assertStorageInvariants(fixture);
    expect(await listDiskFiles(fixture.env.imageRoot)).toEqual([]);
  });

  it("I1 Concurrency Race Fix: concurrent hard-delete vs upload & precheck on same hash never corrupts disk", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const admin = seedUser(fixture, "admin", ["admin"]);
    const { bytes, hash } = await makeColorPng("#6633ff");

    for (let round = 0; round < 10; round++) {
      const seedRes = await uploadBytes(fixture, admin.raw, bytes, `seed-${round}.png`);
      expect(seedRes.status).toBe(201);
      const seeded = (await seedRes.json()) as { id: string };

      const responses = await Promise.all([
        fixture.request(`http://local/api/images/${seeded.id}?hard=true`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${admin.raw}` },
        }),
        uploadBytes(fixture, admin.raw, bytes, `race-up-${round}.png`),
        fixture.request("http://local/api/upload/precheck", {
          method: "POST",
          headers: { Authorization: `Bearer ${admin.raw}`, "content-type": "application/json" },
          body: JSON.stringify({ hash, displayName: `race-pre-${round}.png` }),
        }),
      ]);

      for (const r of responses) {
        expect(r.status).toBeLessThan(500);
      }
      await assertStorageInvariants(fixture);
    }

    // Purge all remaining images and confirm zero orphan files remain on disk:
    const remaining = fixture.db.prepare("SELECT id FROM images").all() as Array<{ id: string }>;
    for (const row of remaining) {
      const res = await fixture.request(`http://local/api/images/${row.id}?hard=true`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${admin.raw}` },
      });
      expect(res.status).toBe(200);
    }
    await assertStorageInvariants(fixture);
    expect(await listDiskFiles(fixture.env.imageRoot)).toEqual([]);
  });

  it("I3 Security Closure: public gallery strictly projects safe fields and never bypasses auth gates", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const owner = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
    const outsider = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
    const { bytes } = await makeColorPng("#00b894");

    const privRes = await uploadBytes(fixture, owner.raw, bytes, "private-secret.png", {
      isPublic: false,
      tags: "private,internal",
    });
    const privImg = (await privRes.json()) as { id: string };

    const pubRes = await uploadBytes(fixture, owner.raw, bytes, "public-showcase.png", {
      isPublic: true,
      tags: "works,blog",
    });
    const pubImg = (await pubRes.json()) as { id: string };

    // Public gallery sees ONLY public image and strictly safe projection keys:
    const galleryRes = await fixture.request("http://local/api/gallery");
    expect(galleryRes.status).toBe(200);
    const gallery = (await galleryRes.json()) as { items: Array<Record<string, unknown>> };
    expect(gallery.items).toHaveLength(1);
    const item = gallery.items[0];
    expect(item.id).toBe(pubImg.id);

    const forbiddenKeys = [
      "ownerUserId",
      "owner_user_id",
      "relativePath",
      "relative_path",
      "hash",
      "deletedAt",
      "deleted_at",
      "tokenId",
      "email",
      "ip",
    ];
    for (const key of forbiddenKeys) {
      expect(item).not.toHaveProperty(key);
    }
    expect(JSON.stringify(item)).not.toContain(owner.userId);
    expect(JSON.stringify(item)).not.toContain(owner.raw);

    // Every write/private endpoint rejects unauthenticated requests with 401:
    const protectedChecks: Array<[string, RequestInit]> = [
      ["http://local/api/me", { method: "GET" }],
      ["http://local/api/images", { method: "GET" }],
      [`http://local/api/images/${pubImg.id}`, { method: "GET" }],
      [
        `http://local/api/images/${pubImg.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ isPublic: false }),
        },
      ],
      [`http://local/api/images/${pubImg.id}`, { method: "DELETE" }],
      [`http://local/api/images/${pubImg.id}?hard=true`, { method: "DELETE" }],
      [`http://local/api/images/${pubImg.id}/restore`, { method: "POST" }],
      [
        "http://local/api/upload/precheck",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ hash: "a".repeat(64) }),
        },
      ],
      ["http://local/api/tokens", { method: "GET" }],
      ["http://local/api/invites", { method: "GET" }],
      ["http://local/api/users", { method: "GET" }],
      ["http://local/api/audit-logs", { method: "GET" }],
    ];
    for (const [url, init] of protectedChecks) {
      const res = await fixture.request(url, init);
      expect(res.status, `expected 401 on ${init.method} ${url}`).toBe(401);
    }

    // Outsider cannot modify, soft-delete, hard-delete, or restore owner's images:
    const outsiderPatch = await fixture.request(`http://local/api/images/${privImg.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${outsider.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ isPublic: true }),
    });
    expect(outsiderPatch.status).toBe(403);

    const outsiderDel = await fixture.request(`http://local/api/images/${privImg.id}?hard=true`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${outsider.raw}` },
    });
    expect(outsiderDel.status).toBe(403);
  });

  it("I4 Pagination Determinism: composite (created_at, id) cursor never skips same-millisecond rows", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const admin = seedUser(fixture, "admin", ["admin"]);
    const sameTs = "2026-12-07T10:00:00.000Z";

    const ins = fixture.db.prepare(
      `INSERT INTO images (id, owner_user_id, display_name, alt_text, source, hash, original_mime, original_ext, width, height, size_bytes, default_variant, is_public, tags, blog_ref_count, created_at)
       VALUES (?, ?, ?, NULL, 'web', ?, 'image/png', 'png', 100, 100, 1000, 'webp', 1, '[]', 0, ?)`,
    );
    const expectedIds: string[] = [];
    for (let i = 0; i < 17; i++) {
      const id = `img_same_${String(i).padStart(2, "0")}`;
      expectedIds.push(id);
      ins.run(
        id,
        admin.userId,
        `same-${i}.png`,
        crypto.createHash("sha256").update(id).digest("hex"),
        sameTs,
      );
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const url = cursor
        ? `http://local/api/images?limit=5&cursor=${encodeURIComponent(cursor)}`
        : "http://local/api/images?limit=5";
      const res = await fixture.request(url, { headers: { Authorization: `Bearer ${admin.raw}` } });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        items: Array<{ id: string }>;
        nextCursor: string | null;
      };
      seen.push(...body.items.map((item) => item.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }

    expect(seen).toHaveLength(17);
    expect([...new Set(seen)].sort()).toEqual(expectedIds.sort());
  });

  it("P0-1 Regression: precheck never exposes other users' private or soft-deleted images", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const memberA = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
    const memberB = seedUser(fixture, "member", ["upload", "images:read"]);
    const { bytes, hash } = await makeColorPng("#cc2255");

    const upA = await uploadBytes(fixture, memberA.raw, bytes, "secret.png", { isPublic: false });
    expect(upA.status).toBe(201);
    const imgA = (await upA.json()) as { id: string };

    // Member B cannot precheck Member A's active private image
    const preB1 = await fixture.request("http://local/api/upload/precheck", {
      method: "POST",
      headers: { Authorization: `Bearer ${memberB.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ hash, displayName: "leaked.png", isPublic: true }),
    });
    expect(preB1.status).toBe(200);
    expect(await preB1.json()).toEqual({ matched: false });

    // Soft-delete Member A's image -> neither Member B nor Member A can precheck it
    const softDel = await fixture.request(`http://local/api/images/${imgA.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${memberA.raw}` },
    });
    expect(softDel.status).toBe(200);

    for (const token of [memberB.raw, memberA.raw]) {
      const pre = await fixture.request("http://local/api/upload/precheck", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ hash, displayName: "revived.png", isPublic: true }),
      });
      expect(pre.status).toBe(200);
      expect(await pre.json()).toEqual({ matched: false });
    }

    // Public gallery remains completely empty
    const gal = (await (await fixture.request("http://local/api/gallery")).json()) as {
      items: unknown[];
    };
    expect(gal.items).toHaveLength(0);

    // Oversized precheck sizeBytes is rejected with 413
    const tooBig = await fixture.request("http://local/api/upload/precheck", {
      method: "POST",
      headers: { Authorization: `Bearer ${memberA.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ hash, displayName: "huge.png", sizeBytes: fixture.env.maxUploadBytes + 1 }),
    });
    expect(tooBig.status).toBe(413);
  });

  it("P0-2 Regression: restricted-scope admin token cannot escalate privileges", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const adminUploadOnly = seedUser(fixture, "admin", ["upload"]);
    const adminTokensOnly = seedUser(fixture, "admin", ["tokens:manage"]);

    const deniedCalls: Array<[string, RequestInit]> = [
      ["http://local/api/users", { method: "GET" }],
      ["http://local/api/audit-logs", { method: "GET" }],
      ["http://local/api/invites", { method: "GET" }],
      ["http://local/api/images", { method: "GET" }],
      [
        "http://local/api/tokens",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "escalated", scopes: ["admin"] }),
        },
      ],
    ];

    for (const [url, init] of deniedCalls) {
      const res = await fixture.request(url, {
        ...init,
        headers: { ...init.headers, Authorization: `Bearer ${adminUploadOnly.raw}` },
      });
      expect(res.status, `expected 403 for upload-only admin on ${url}`).toBe(403);
    }

    // Even admin with tokens:manage (without admin scope) cannot mint an admin-scoped token
    const mintAdmin = await fixture.request("http://local/api/tokens", {
      method: "POST",
      headers: { Authorization: `Bearer ${adminTokensOnly.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ name: "sneaky-admin", scopes: ["admin"] }),
    });
    expect(mintAdmin.status).toBe(403);
  });

  it("P1-1 Regression: public gallery tag filter pushes down to SQL and paginates without truncation", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const admin = seedUser(fixture, "admin", ["admin"]);
    const ins = fixture.db.prepare(
      `INSERT INTO images (id, owner_user_id, display_name, alt_text, source, hash, original_mime, original_ext, width, height, size_bytes, default_variant, is_public, tags, blog_ref_count, created_at)
       VALUES (?, ?, ?, NULL, 'web', ?, 'image/png', 'png', 100, 100, 1000, 'webp', 1, ?, 0, ?)`,
    );

    const baseTs = Date.parse("2026-01-01T00:00:00.000Z");
    const expectedRare: string[] = [];
    for (let i = 0; i < 10; i++) {
      const id = `img_rare_${String(i).padStart(2, "0")}`;
      expectedRare.push(id);
      ins.run(
        id,
        admin.userId,
        `${id}.png`,
        crypto.createHash("sha256").update(id).digest("hex"),
        JSON.stringify(["rare-tag", "works"]),
        new Date(baseTs + i * 1000).toISOString(),
      );
    }
    for (let i = 0; i < 50; i++) {
      const id = `img_common_${String(i).padStart(2, "0")}`;
      ins.run(
        id,
        admin.userId,
        `${id}.png`,
        crypto.createHash("sha256").update(id).digest("hex"),
        JSON.stringify(["common"]),
        new Date(baseTs + (100 + i) * 1000).toISOString(),
      );
    }

    const found: string[] = [];
    let cursor: string | null = null;
    for (let p = 0; p < 5; p++) {
      const url = cursor
        ? `http://local/api/gallery?limit=5&tag=rare-tag&cursor=${encodeURIComponent(cursor)}`
        : "http://local/api/gallery?limit=5&tag=rare-tag";
      const res = await fixture.request(url);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { items: Array<{ id: string }>; nextCursor: string | null };
      found.push(...body.items.map((x) => x.id));
      cursor = body.nextCursor;
      if (!cursor) break;
    }

    expect(found).toHaveLength(10);
    expect([...new Set(found)].sort()).toEqual(expectedRare.sort());
  });

  it("P1-5 & P2 Regressions: malformed multipart/cursor/patch, admin self-disable & blogRefCount guard", async () => {
    const fixture = await createFixture();
    cleanups.push(fixture.cleanup);
    const admin1 = seedUser(fixture, "admin", ["admin"]);
    const admin2 = seedUser(fixture, "admin", ["admin"]);
    const member = seedUser(fixture, "member", ["upload", "images:read", "images:delete"]);
    const { bytes } = await makeColorPng("#445566");

    // P1-5: Non-multipart body to /api/upload returns 400 (not 500)
    const badMultipart = await fixture.request("http://local/api/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${member.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ hello: "world" }),
    });
    expect(badMultipart.status).toBe(400);

    // P2-1: Malformed cursors return 400 VALIDATION_FAILED
    expect((await fixture.request("http://local/api/gallery?cursor=!!!bad!!!")).status).toBe(400);
    expect(
      (
        await fixture.request("http://local/api/images?cursor=zzzz", {
          headers: { Authorization: `Bearer ${admin1.raw}` },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fixture.request("http://local/api/audit-logs?cursor=not-iso|id1", {
          headers: { Authorization: `Bearer ${admin1.raw}` },
        })
      ).status,
    ).toBe(400);

    // P2-2: PATCH strict validation & admin-only blogRefCount
    const up = await uploadBytes(fixture, member.raw, bytes, "patchme.png");
    const img = (await up.json()) as { id: string };

    const memberRefPatch = await fixture.request(`http://local/api/images/${img.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${member.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ blogRefCount: 5 }),
    });
    expect(memberRefPatch.status).toBe(403);

    const badTypePatch = await fixture.request(`http://local/api/images/${img.id}`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${member.raw}`, "content-type": "application/json" },
      body: JSON.stringify({ isPublic: "yes" }),
    });
    expect(badTypePatch.status).toBe(400);

    // P2-3: Admin cannot disable self or another admin
    const selfDisable = await fixture.request(`http://local/api/users/${admin1.userId}/disable`, {
      method: "POST",
      headers: { Authorization: `Bearer ${admin1.raw}` },
    });
    expect(selfDisable.status).toBe(403);

    const peerAdminDisable = await fixture.request(`http://local/api/users/${admin2.userId}/disable`, {
      method: "POST",
      headers: { Authorization: `Bearer ${admin1.raw}` },
    });
    expect(peerAdminDisable.status).toBe(403);
  });
});
