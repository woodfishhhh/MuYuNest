import type {
  ImageRecord,
  ImageSource,
  UpdateImageRequest,
  UploadPrecheckRequest,
} from "@woodfish-nest/shared";
import { Hono } from "hono";
import { nanoid } from "nanoid";

import { ensureScope } from "../auth.js";
import {
  getAuth,
  jsonError,
  makeAudit,
  normalizeTags,
  parseBoundedInt,
  readJson,
  requireAuth,
  type AppBindings,
  type AppContext,
} from "../http.js";
import {
  isAllowedImageMime,
  isValidSha256Hex,
  prepareUploadedFile,
  sanitizeDisplayName,
  storeUploadedFile,
  unlinkUnderRoot,
  verifyFilesExist,
} from "../storage.js";

const SOURCES = new Set<ImageSource>(["web", "typora", "cli", "api", "migration"]);
const normSource = (v: unknown): ImageSource =>
  typeof v === "string" && SOURCES.has(v.trim() as ImageSource) ? (v.trim() as ImageSource) : "api";
const toBool = (v: unknown) => v === true || v === "true" || v === "1";

async function tryReuseHash(
  c: AppContext,
  hash: string,
  meta: {
    displayName: string;
    altText: string | null;
    source: ImageSource;
    isPublic: boolean;
    tags: string[];
    action: string;
  },
  mode: "precheck" | "upload",
) {
  const repo = c.get("repo");
  const env = c.get("env");
  const auth = getAuth(c);
  const existing =
    mode === "precheck"
      ? repo.findPrecheckTemplate(hash, auth.user.id)
      : repo.findUploadDedupTemplate(hash);
  if (!existing) return null;
  if (existing.row.sizeBytes > env.maxUploadBytes || !isAllowedImageMime(existing.row.originalMime)) {
    return null;
  }
  if (!(await verifyFilesExist(env, existing.variants.map((v) => v.relativePath)))) {
    return null;
  }

  const id = `img_${nanoid(12)}`;
  const createdAt = new Date().toISOString();
  const base = {
    id,
    displayName: meta.displayName,
    width: existing.row.width,
    height: existing.row.height,
    sizeBytes: existing.row.sizeBytes,
    mime: existing.row.originalMime,
    hash,
    createdAt,
    defaultVariant: existing.row.defaultVariant,
    isPublic: meta.isPublic,
    tags: meta.tags,
    variants: existing.variants,
  };
  repo.saveImage(
    {
      ...base,
      ownerUserId: auth.user.id,
      altText: meta.altText,
      source: meta.source,
      originalExt: existing.row.originalExt,
    },
    makeAudit(c, meta.action, "image", id, {
      instant: true,
      hash,
      mime: base.mime,
      sizeBytes: base.sizeBytes,
    }),
  );
  return repo.uploadResponse({ ...base, instant: true });
}

function loadOwned(
  c: AppContext,
  allowDeleted = false,
  forbiddenCode: "AUTH_FORBIDDEN" | "IMAGE_DELETE_FORBIDDEN" = "AUTH_FORBIDDEN",
): { ok: true; image: ImageRecord } | { ok: false; response: Response } {
  const auth = getAuth(c);
  const id = c.req.param("id");
  const image = id ? c.get("repo").getImage(id) : null;
  if (!image || (!allowDeleted && image.deletedAt)) {
    return { ok: false, response: jsonError(c, 404, "IMAGE_NOT_FOUND", "Image not found.") };
  }
  const isFullAdmin = auth.user.role === "admin" && ensureScope(auth, "admin");
  if (!isFullAdmin && image.ownerUserId !== auth.user.id) {
    return { ok: false, response: jsonError(c, 403, forbiddenCode, "Forbidden.") };
  }
  return { ok: true, image };
}

function withOwnedLock(
  c: AppContext,
  allowDeleted: boolean,
  forbiddenCode: "AUTH_FORBIDDEN" | "IMAGE_DELETE_FORBIDDEN",
  fn: (current: ImageRecord) => Promise<Response>,
) {
  const owned = loadOwned(c, allowDeleted, forbiddenCode);
  if (!owned.ok) return owned.response;
  return c.get("contentLock").run(owned.image.hash, async () => {
    const current = c.get("repo").getImage(owned.image.id);
    if (!current || (!allowDeleted && current.deletedAt)) {
      return jsonError(c, 404, "IMAGE_NOT_FOUND", "Image not found.");
    }
    return fn(current);
  });
}

export function createImageRoutes() {
  const routes = new Hono<AppBindings>();

  routes.get("/api/gallery", (c) => {
    const limit = parseBoundedInt(c.req.query("limit"), 24, 1, 60);
    const tag = c.req.query("tag")?.trim().toLowerCase() || undefined;
    c.header("cache-control", "public, max-age=15");
    return c.json(c.get("repo").listPublicGallery(limit, c.req.query("cursor"), tag));
  });

  routes.post("/api/upload/precheck", requireAuth("upload"), async (c) => {
    const body = await readJson<UploadPrecheckRequest>(c);
    const hash = typeof body?.hash === "string" ? body.hash.trim().toLowerCase() : "";
    if (!isValidSha256Hex(hash)) {
      return jsonError(c, 400, "VALIDATION_FAILED", "Valid 64-char SHA-256 hex hash is required.");
    }
    if (body?.sizeBytes !== undefined) {
      if (typeof body.sizeBytes !== "number" || !Number.isFinite(body.sizeBytes) || body.sizeBytes <= 0) {
        return jsonError(c, 400, "VALIDATION_FAILED", "sizeBytes must be a positive number.");
      }
      if (body.sizeBytes > c.get("env").maxUploadBytes) {
        return jsonError(c, 413, "UPLOAD_TOO_LARGE", "File exceeds upload limit.");
      }
    }
    const altText =
      typeof body?.altText === "string" && body.altText.trim()
        ? body.altText.trim().slice(0, 240)
        : null;
    return c.get("contentLock").run(hash, async () => {
      const reused = await tryReuseHash(
        c,
        hash,
        {
          displayName: sanitizeDisplayName(
            typeof body?.displayName === "string" ? body.displayName : "upload",
          ),
          altText,
          source: normSource(body?.source ?? "web"),
          isPublic: toBool(body?.isPublic),
          tags: normalizeTags(body?.tags),
          action: "image.upload.instant",
        },
        "precheck",
      );
      return reused ? c.json({ matched: true, image: reused }, 201) : c.json({ matched: false });
    });
  });

  routes.post("/api/upload", requireAuth("upload"), async (c) => {
    const env = c.get("env");
    const repo = c.get("repo");
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return jsonError(c, 400, "VALIDATION_FAILED", "Expected multipart/form-data body.");
    }
    const files = form
      .getAll("file")
      .filter((entry): entry is File => entry instanceof File && entry.size > 0);
    if (files.length !== 1) {
      return jsonError(
        c,
        400,
        "VALIDATION_FAILED",
        files.length === 0 ? "No file uploaded." : "Only one file is supported per request.",
      );
    }
    if (files[0].size > env.maxUploadBytes) {
      return jsonError(c, 413, "UPLOAD_TOO_LARGE", "File exceeds upload limit.");
    }

    const source = normSource(form.get("source"));
    const isPublic = toBool(form.get("isPublic"));
    const tags = normalizeTags(form.get("tags"));

    let prepared;
    try {
      prepared = await prepareUploadedFile({ file: files[0] });
    } catch (error) {
      if (error instanceof Error && error.message === "UPLOAD_UNSUPPORTED_TYPE") {
        return jsonError(c, 415, "UPLOAD_UNSUPPORTED_TYPE", "Unsupported image MIME.");
      }
      c.get("logger").error({ error, requestId: c.get("requestId") }, "image processing failed");
      return jsonError(c, 500, "UPLOAD_PROCESSING_FAILED", "Failed to process image.");
    }

    return c.get("contentLock").run(prepared.hash, async () => {
      try {
        const reused = await tryReuseHash(
          c,
          prepared.hash,
          {
            displayName: prepared.displayName,
            altText: null,
            source,
            isPublic,
            tags,
            action: "image.upload",
          },
          "upload",
        );
        if (reused) return c.json(reused, 201);
      } catch (error) {
        c.get("logger").error({ error, requestId: c.get("requestId") }, "db write failed");
        return jsonError(c, 500, "INTERNAL_ERROR", "Failed to save image metadata.");
      }

      let stored;
      try {
        stored = await storeUploadedFile(env, prepared);
      } catch (error) {
        c.get("logger").error({ error, requestId: c.get("requestId") }, "image processing failed");
        return jsonError(c, 500, "UPLOAD_PROCESSING_FAILED", "Failed to process image.");
      }

      try {
        repo.saveImage(
          { ...stored, ownerUserId: getAuth(c).user.id, altText: null, source, isPublic, tags },
          makeAudit(c, "image.upload", "image", stored.id, {
            mime: stored.mime,
            sizeBytes: stored.sizeBytes,
          }),
        );
      } catch (error) {
        await unlinkUnderRoot(
          env,
          repo.unreferencedPaths(stored.variants.map((v) => v.relativePath)),
          (rel, err) =>
            c.get("logger").warn({ rel, err, requestId: c.get("requestId") }, "rollback unlink failed"),
        );
        c.get("logger").error({ error, requestId: c.get("requestId") }, "db write failed");
        return jsonError(c, 500, "INTERNAL_ERROR", "Failed to save image metadata.");
      }

      return c.json(repo.uploadResponse({ ...stored, instant: false, isPublic, tags }), 201);
    });
  });

  routes.get("/api/images", requireAuth("images:read"), (c) => {
    const auth = getAuth(c);
    const limit = parseBoundedInt(c.req.query("limit"), 20, 1, 100);
    const isFullAdmin = auth.user.role === "admin" && ensureScope(auth, "admin");
    return c.json(
      c.get("repo").listImages(isFullAdmin ? null : auth.user.id, limit, c.req.query("cursor")),
    );
  });

  routes.get("/api/images/:id", requireAuth("images:read"), (c) => {
    const owned = loadOwned(c);
    return owned.ok ? c.json(owned.image) : owned.response;
  });

  routes.patch("/api/images/:id", requireAuth("upload"), async (c) => {
    const body = await readJson<UpdateImageRequest>(c);
    if (!body) return jsonError(c, 400, "VALIDATION_FAILED", "Invalid JSON body.");

    const auth = getAuth(c);
    if (body.displayName !== undefined && (typeof body.displayName !== "string" || !body.displayName.trim())) {
      return jsonError(c, 400, "VALIDATION_FAILED", "displayName must be a non-empty string.");
    }
    if (body.altText !== undefined && body.altText !== null && typeof body.altText !== "string") {
      return jsonError(c, 400, "VALIDATION_FAILED", "altText must be a string or null.");
    }
    if (body.isPublic !== undefined && typeof body.isPublic !== "boolean") {
      return jsonError(c, 400, "VALIDATION_FAILED", "isPublic must be a boolean.");
    }
    if (
      body.tags !== undefined &&
      (!Array.isArray(body.tags) || !body.tags.every((t) => typeof t === "string"))
    ) {
      return jsonError(c, 400, "VALIDATION_FAILED", "tags must be an array of strings.");
    }
    if (body.blogRefCount !== undefined) {
      if (!(auth.user.role === "admin" && ensureScope(auth, "admin"))) {
        return jsonError(c, 403, "AUTH_FORBIDDEN", "Only admin can update blogRefCount.");
      }
      if (
        typeof body.blogRefCount !== "number" ||
        !Number.isInteger(body.blogRefCount) ||
        body.blogRefCount < 0
      ) {
        return jsonError(c, 400, "VALIDATION_FAILED", "blogRefCount must be a non-negative integer.");
      }
    }

    return withOwnedLock(c, false, "AUTH_FORBIDDEN", async (img) => {
      const displayName =
        body.displayName !== undefined ? sanitizeDisplayName(body.displayName) : img.displayName;
      const altText =
        body.altText === undefined
          ? img.altText
          : body.altText === null
            ? null
            : body.altText.trim().slice(0, 240) || null;
      const isPublic = body.isPublic ?? Boolean(img.isPublic);
      const tags = body.tags !== undefined ? normalizeTags(body.tags) : (img.tags ?? []);
      const blogRefCount = body.blogRefCount ?? (img.blogRefCount ?? 0);

      const repo = c.get("repo");
      const updated = repo.run(
        "UPDATE images SET display_name = ?, alt_text = ?, is_public = ?, tags = ?, blog_ref_count = ? WHERE id = ? AND deleted_at IS NULL",
        displayName,
        altText,
        isPublic ? 1 : 0,
        JSON.stringify(tags),
        blogRefCount,
        img.id,
      );
      if (updated.changes === 0) {
        return jsonError(c, 404, "IMAGE_NOT_FOUND", "Image not found.");
      }
      repo.writeAudit(
        makeAudit(c, "image.update", "image", img.id, { isPublic, tags, blogRefCount }),
      );
      return c.json(repo.getImage(img.id));
    });
  });

  routes.post("/api/images/:id/restore", requireAuth("images:delete"), (c) =>
    withOwnedLock(c, true, "IMAGE_DELETE_FORBIDDEN", async (current) => {
      const repo = c.get("repo");
      if (!current.deletedAt) {
        return jsonError(c, 404, "IMAGE_NOT_FOUND", "Deleted image not found.");
      }
      if (!(await verifyFilesExist(c.get("env"), current.variants.map((v) => v.relativePath)))) {
        return jsonError(c, 404, "IMAGE_NOT_FOUND", "Underlying image files are missing.");
      }
      repo.run(
        "UPDATE images SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL",
        current.id,
      );
      repo.writeAudit(makeAudit(c, "image.restore", "image", current.id));
      return c.json({ id: current.id, ok: true, restored: true });
    }),
  );

  routes.delete("/api/images/:id", requireAuth("images:delete"), (c) => {
    const hard = toBool(c.req.query("hard"));
    return withOwnedLock(c, hard, "IMAGE_DELETE_FORBIDDEN", async (current) => {
      const repo = c.get("repo");
      if (hard) {
        const res = repo.hardDeleteImage(
          current.id,
          makeAudit(c, "image.purge", "image", current.id, { hash: current.hash }),
        );
        if (!res.deleted) return jsonError(c, 404, "IMAGE_NOT_FOUND", "Image not found.");
        const removedFiles = await unlinkUnderRoot(
          c.get("env"),
          res.unreferencedPaths,
          (rel, err) =>
            c.get("logger").warn({ rel, err, requestId: c.get("requestId") }, "purge unlink failed"),
        );
        return c.json({ id: current.id, ok: true, purged: true, removedFiles });
      }
      const deletedAt = new Date().toISOString();
      if (
        repo.run(
          "UPDATE images SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL",
          deletedAt,
          current.id,
        ).changes === 0
      ) {
        return jsonError(c, 404, "IMAGE_NOT_FOUND", "Image not found.");
      }
      repo.writeAudit(makeAudit(c, "image.delete", "image", current.id));
      return c.json({ deletedAt, id: current.id, ok: true });
    });
  });

  return routes;
}
