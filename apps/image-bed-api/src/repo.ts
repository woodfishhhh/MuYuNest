import type Database from "better-sqlite3";
import {
  buildMarkdownImage,
  type AuditLogRecord,
  type ImageRecord,
  type ImageSource,
  type ImageVariant,
  type PublicGalleryItem,
  type TokenRecord,
  type TokenScope,
  type UploadImageResponse,
} from "@woodfish-nest/shared";
import { nanoid } from "nanoid";

import { parseScopes } from "./auth.js";
import { KnownApiError } from "./http.js";
import type { StoredImageVariant } from "./storage.js";

export const TOKEN_SCOPES: ReadonlySet<string> = new Set<TokenScope>([
  "upload",
  "images:read",
  "images:delete",
  "tokens:manage",
  "invites:manage",
  "admin",
]);

export interface AuditInput {
  action: string;
  actorUserId: string | null;
  ip: string | null;
  metadata: Record<string, unknown> | null;
  targetId: string;
  targetType: string;
  tokenId: string | null;
  userAgent: string | null;
}

export interface SaveImageInput {
  id: string;
  ownerUserId: string;
  displayName: string;
  altText: string | null;
  source: ImageSource;
  hash: string;
  mime: string;
  originalExt: string;
  width: number;
  height: number;
  sizeBytes: number;
  defaultVariant: "original" | "webp";
  isPublic: boolean;
  tags: string[];
  createdAt: string;
  variants: StoredImageVariant[];
}

type RawImage = Omit<ImageRecord, "variants" | "isPublic" | "tags" | "defaultVariant"> & {
  defaultVariant: "original" | "webp";
  isPublic: number;
  tags: string;
};

const MAX_CURSOR: [string, string] = ["9999-12-31T23:59:59.999Z", "\uffff"];
const ISO_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const IMG_COLS = `id, owner_user_id AS ownerUserId, display_name AS displayName, alt_text AS altText,
  source, hash, original_mime AS originalMime, original_ext AS originalExt, width, height,
  size_bytes AS sizeBytes, default_variant AS defaultVariant, is_public AS isPublic, tags,
  blog_ref_count AS blogRefCount, created_at AS createdAt, deleted_at AS deletedAt`;

export const isTokenScope = (scope: string): scope is TokenScope => TOKEN_SCOPES.has(scope);

export function decodeCursor(raw: string | undefined): [string, string] {
  if (raw === undefined || raw.trim().length === 0) return MAX_CURSOR;
  const sep = raw.indexOf("|");
  const ts = sep === -1 ? raw.trim() : raw.slice(0, sep);
  const id = sep === -1 ? "" : raw.slice(sep + 1);
  if (!ISO_TS_RE.test(ts) || !Number.isFinite(Date.parse(ts))) {
    throw new KnownApiError(400, "VALIDATION_FAILED", "Invalid pagination cursor.");
  }
  if (sep !== -1 && (id.length === 0 || id.length > 128 || /[\u0000-\u001f]/.test(id))) {
    throw new KnownApiError(400, "VALIDATION_FAILED", "Invalid pagination cursor.");
  }
  return [ts, id];
}

export function parseTagsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const nextCursor = (rows: ReadonlyArray<{ createdAt: string; id: string }>, hasMore: boolean) => {
  const last = rows[rows.length - 1];
  return hasMore && last ? `${last.createdAt}|${last.id}` : null;
};

const SQL = {
  getImage: `SELECT ${IMG_COLS} FROM images WHERE id = ? LIMIT 1`,
  findUploadByHash: `SELECT ${IMG_COLS} FROM images WHERE hash = ? ORDER BY deleted_at IS NOT NULL ASC, created_at DESC LIMIT 1`,
  findPrecheckByHash: `SELECT ${IMG_COLS} FROM images WHERE hash = ? AND deleted_at IS NULL AND (owner_user_id = ? OR is_public = 1) ORDER BY created_at DESC LIMIT 1`,
  listAdmin: `SELECT ${IMG_COLS} FROM images WHERE deleted_at IS NULL AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`,
  listOwner: `SELECT ${IMG_COLS} FROM images WHERE owner_user_id = ? AND deleted_at IS NULL AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`,
  listPublic: `SELECT ${IMG_COLS} FROM images WHERE is_public = 1 AND deleted_at IS NULL AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`,
  listPublicByTag: `SELECT ${IMG_COLS} FROM images WHERE is_public = 1 AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM json_each(images.tags) WHERE value = ?) AND (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?`,
  variantsBatch:
    "SELECT image_id AS imageId, kind, mime, relative_path AS relativePath, public_url AS publicUrl, width, height, size_bytes AS sizeBytes FROM image_variants WHERE image_id IN (SELECT value FROM json_each(?))",
  variantsByImage:
    "SELECT kind, mime, relative_path AS relativePath, public_url AS publicUrl, width, height, size_bytes AS sizeBytes FROM image_variants WHERE image_id = ?",
  hasVariantPath: "SELECT 1 FROM image_variants WHERE relative_path = ? LIMIT 1",
  insertImage:
    "INSERT INTO images (id, owner_user_id, display_name, alt_text, source, hash, original_mime, original_ext, width, height, size_bytes, default_variant, is_public, tags, blog_ref_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)",
  insertVariant:
    "INSERT INTO image_variants (id, image_id, kind, mime, relative_path, public_url, width, height, size_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  insertAudit:
    "INSERT INTO audit_logs (id, actor_user_id, token_id, action, target_type, target_id, ip, user_agent, metadata_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  listAudit:
    "SELECT id, actor_user_id AS actorUserId, token_id AS tokenId, action, target_type AS targetType, target_id AS targetId, ip, user_agent AS userAgent, metadata_json AS metadataJson, created_at AS createdAt FROM audit_logs WHERE (created_at, id) < (?, ?) ORDER BY created_at DESC, id DESC LIMIT ?",
};

export class ImageBedRepo {
  private readonly cache = new Map<string, Database.Statement>();
  private readonly pluckCache = new Map<string, Database.Statement>();

  constructor(private readonly db: Database.Database) {
    // Pre-compile all hot-path statements at startup.
    for (const sql of Object.values(SQL)) {
      this.stmt(sql);
    }
    this.pluck(SQL.hasVariantPath);
  }

  private stmt(sql: string) {
    let compiled = this.cache.get(sql);
    if (!compiled) {
      compiled = this.db.prepare(sql);
      this.cache.set(sql, compiled);
    }
    return compiled;
  }

  private pluck(sql: string) {
    let compiled = this.pluckCache.get(sql);
    if (!compiled) {
      compiled = this.db.prepare(sql).pluck();
      this.pluckCache.set(sql, compiled);
    }
    return compiled;
  }

  get<T>(sql: string, ...params: unknown[]): T | undefined {
    return this.stmt(sql).get(...params) as T | undefined;
  }

  all<T>(sql: string, ...params: unknown[]): T[] {
    return this.stmt(sql).all(...params) as T[];
  }

  run(sql: string, ...params: unknown[]) {
    return this.stmt(sql).run(...params);
  }

  tx<T>(fn: () => T): T {
    return this.db.transaction(fn)();
  }

  writeAudit(a: AuditInput) {
    this.run(
      SQL.insertAudit,
      `audit_${nanoid(12)}`,
      a.actorUserId,
      a.tokenId,
      a.action,
      a.targetType,
      a.targetId,
      a.ip,
      a.userAgent,
      a.metadata ? JSON.stringify(a.metadata) : null,
      new Date().toISOString(),
    );
  }

  saveImage(input: SaveImageInput, audit: AuditInput) {
    this.tx(() => {
      this.run(
        SQL.insertImage,
        input.id,
        input.ownerUserId,
        input.displayName,
        input.altText,
        input.source,
        input.hash,
        input.mime,
        input.originalExt,
        input.width,
        input.height,
        input.sizeBytes,
        input.defaultVariant,
        input.isPublic ? 1 : 0,
        JSON.stringify(input.tags),
        input.createdAt,
      );
      for (const v of input.variants) {
        this.run(
          SQL.insertVariant,
          `${input.id}_${v.kind}`,
          input.id,
          v.kind,
          v.mime,
          v.relativePath,
          v.publicUrl,
          v.width,
          v.height,
          v.sizeBytes,
          input.createdAt,
        );
      }
      this.writeAudit(audit);
    });
  }

  hardDeleteImage(id: string, audit: AuditInput) {
    return this.tx(() => {
      const variants = this.all<ImageVariant>(SQL.variantsByImage, id);
      this.run("DELETE FROM image_variants WHERE image_id = ?", id);
      if (this.run("DELETE FROM images WHERE id = ?", id).changes === 0) {
        return { deleted: false, unreferencedPaths: [] as string[] };
      }
      this.writeAudit(audit);
      return {
        deleted: true,
        unreferencedPaths: this.unreferencedPaths(variants.map((v) => v.relativePath)),
      };
    });
  }

  unreferencedPaths(paths: string[]) {
    const check = this.pluck(SQL.hasVariantPath);
    return paths.filter((rel) => !check.get(rel));
  }

  getImage(id: string): ImageRecord | null {
    const row = this.get<RawImage>(SQL.getImage, id);
    if (!row) return null;
    return {
      ...row,
      isPublic: row.isPublic === 1,
      tags: parseTagsJson(row.tags),
      variants: this.all<ImageVariant>(SQL.variantsByImage, id),
    };
  }

  findPrecheckTemplate(hash: string, ownerUserId: string) {
    const row = this.get<RawImage>(SQL.findPrecheckByHash, hash, ownerUserId);
    return row ? { row, variants: this.all<ImageVariant>(SQL.variantsByImage, row.id) } : null;
  }

  findUploadDedupTemplate(hash: string) {
    const row = this.get<RawImage>(SQL.findUploadByHash, hash);
    return row ? { row, variants: this.all<ImageVariant>(SQL.variantsByImage, row.id) } : null;
  }

  private hydrate(rows: RawImage[]): ImageRecord[] {
    if (rows.length === 0) return [];
    const byId = new Map<string, ImageVariant[]>();
    for (const { imageId, ...v } of this.all<ImageVariant & { imageId: string }>(
      SQL.variantsBatch,
      JSON.stringify(rows.map((r) => r.id)),
    )) {
      const list = byId.get(imageId) ?? [];
      list.push(v);
      byId.set(imageId, list);
    }
    return rows.map((row) => ({
      ...row,
      isPublic: row.isPublic === 1,
      tags: parseTagsJson(row.tags),
      variants: byId.get(row.id) ?? [],
    }));
  }

  listImages(ownerId: string | null, limit: number, cursor: string | undefined) {
    const [ts, id] = decodeCursor(cursor);
    const rows = ownerId
      ? this.all<RawImage>(SQL.listOwner, ownerId, ts, id, limit + 1)
      : this.all<RawImage>(SQL.listAdmin, ts, id, limit + 1);
    const trimmed = rows.slice(0, limit);
    return { items: this.hydrate(trimmed), nextCursor: nextCursor(trimmed, rows.length > limit) };
  }

  listPublicGallery(limit: number, cursor: string | undefined, tag?: string) {
    const [ts, id] = decodeCursor(cursor);
    const rows = tag
      ? this.all<RawImage>(SQL.listPublicByTag, tag, ts, id, limit + 1)
      : this.all<RawImage>(SQL.listPublic, ts, id, limit + 1);
    const trimmed = rows.slice(0, limit);
    const items: PublicGalleryItem[] = this.hydrate(trimmed).map((img) => {
      const display = img.variants.find((v) => v.kind === img.defaultVariant) ?? img.variants[0];
      const thumb = img.variants.find((v) => v.kind === "thumb") ?? display;
      return {
        id: img.id,
        displayName: img.displayName,
        altText: img.altText,
        width: img.width,
        height: img.height,
        sizeBytes: img.sizeBytes,
        webpSizeBytes: img.variants.find((v) => v.kind === "webp")?.sizeBytes ?? null,
        defaultVariant: img.defaultVariant,
        url: display?.publicUrl ?? "",
        thumbnailUrl: thumb?.publicUrl ?? "",
        tags: img.tags ?? [],
        blogRefCount: img.blogRefCount ?? 0,
        createdAt: img.createdAt,
      };
    });
    return { items, nextCursor: nextCursor(trimmed, rows.length > limit) };
  }

  listAuditLogs(limit: number, cursor: string | undefined) {
    const [ts, id] = decodeCursor(cursor);
    const rows = this.all<AuditLogRecord>(SQL.listAudit, ts, id, limit + 1);
    const items = rows.slice(0, limit);
    return { items, nextCursor: nextCursor(items, rows.length > limit) };
  }

  listTokens(userId: string): TokenRecord[] {
    const rows = this.all<Omit<TokenRecord, "scopes"> & { scopes: string }>(
      "SELECT id, user_id AS userId, name, scopes, created_at AS createdAt, last_used_at AS lastUsedAt, expires_at AS expiresAt, revoked_at AS revokedAt FROM tokens WHERE user_id = ? ORDER BY created_at DESC",
      userId,
    );
    return rows.map((row) => ({ ...row, scopes: parseScopes(row.scopes).filter(isTokenScope) }));
  }

  uploadResponse(
    input: Omit<SaveImageInput, "ownerUserId" | "altText" | "source" | "originalExt"> & {
      instant: boolean;
    },
  ): UploadImageResponse {
    const orig = input.variants.find((v) => v.kind === "original") ?? input.variants[0];
    const webp = input.variants.find((v) => v.kind === "webp");
    const thumb = input.variants.find((v) => v.kind === "thumb");
    const url = (input.defaultVariant === "webp" ? webp?.publicUrl : orig?.publicUrl) ?? "";
    return {
      id: input.id,
      displayName: input.displayName,
      width: input.width,
      height: input.height,
      sizeBytes: input.sizeBytes,
      mime: input.mime,
      hash: input.hash,
      url,
      originalUrl: orig?.publicUrl ?? url,
      thumbnailUrl: thumb?.publicUrl ?? null,
      webpSizeBytes: webp?.sizeBytes ?? null,
      markdown: buildMarkdownImage(url, input.displayName),
      createdAt: input.createdAt,
      defaultVariant: input.defaultVariant,
      instant: input.instant,
      isPublic: input.isPublic,
      tags: input.tags,
    };
  }
}

export const createImageBedRepo = (db: Database.Database) => new ImageBedRepo(db);
