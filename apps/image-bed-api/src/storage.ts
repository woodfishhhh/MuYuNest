import crypto from "node:crypto";
import { link, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { buildMarkdownImage, buildPublicImageUrl, type ImageVariantKind } from "@woodfish-nest/shared";
import { nanoid } from "nanoid";
import sharp from "sharp";

import type { AppEnv } from "./env.js";

const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export interface StoredImageVariant {
  kind: ImageVariantKind;
  mime: string;
  relativePath: string;
  publicUrl: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
}

export interface StoredImageResult {
  id: string;
  displayName: string;
  width: number;
  height: number;
  sizeBytes: number;
  mime: string;
  hash: string;
  url: string;
  originalUrl: string;
  thumbnailUrl: string | null;
  markdown: string;
  createdAt: string;
  defaultVariant: "webp" | "original";
  originalExt: string;
  variants: StoredImageVariant[];
}

export interface UploadableFile {
  file: File;
  displayName?: string;
}

export interface PreparedUpload {
  displayName: string;
  rawBytes: Buffer;
  detectedMime: string;
  hash: string;
  now: Date;
  year: string;
  month: string;
  contentKey: string;
  width: number;
  height: number;
}

export class KeyedAsyncLock {
  private readonly tails = new Map<string, Promise<void>>();

  public get size() {
    return this.tails.size;
  }

  public async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const nextTail = previous.then(
      () => current,
      () => current,
    );
    this.tails.set(key, nextTail);

    try {
      await previous;
      return await task();
    } finally {
      release();
      if (this.tails.get(key) === nextTail) {
        this.tails.delete(key);
      }
    }
  }
}

export async function prepareUploadedFile(input: UploadableFile): Promise<PreparedUpload> {
  const { file } = input;
  const displayName = sanitizeDisplayName(input.displayName || file.name || "upload");
  const rawBytes = Buffer.from(await file.arrayBuffer());
  const detectedMime = detectMime(rawBytes);
  if (!detectedMime || !ALLOWED_MIME.has(detectedMime)) {
    throw new Error("UPLOAD_UNSUPPORTED_TYPE");
  }

  if (detectedMime === "image/svg+xml") {
    throw new Error("UPLOAD_UNSUPPORTED_TYPE");
  }

  const metadata = await sharp(rawBytes, { animated: detectedMime === "image/gif" }).metadata();
  const hash = crypto.createHash("sha256").update(rawBytes).digest("hex");
  const now = new Date();
  const year = String(now.getUTCFullYear());
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");

  return {
    displayName,
    rawBytes,
    detectedMime,
    hash,
    now,
    year,
    month,
    contentKey: `${year}/${month}/${hash}`,
    width: metadata.width ?? 0,
    height: metadata.height ?? 0,
  };
}

export async function storeUploadedFile(
  env: AppEnv,
  input: UploadableFile | PreparedUpload,
): Promise<StoredImageResult> {
  const prepared = "contentKey" in input ? input : await prepareUploadedFile(input);
  const { displayName, rawBytes, detectedMime, hash, now, year, month, width, height } = prepared;
  const id = `img_${nanoid(12)}`;
  const createdAt = now.toISOString();

  const createdAbsPaths: string[] = [];
  const originalExt = mimeToExt(detectedMime);
  const originalRelativePath = path.join("original", year, month, `${hash}.${originalExt}`).replace(/\\/g, "/");
  const originalAbsPath = resolveUnderRoot(env.imageRoot, originalRelativePath);
  await writeContentAddressedFile(originalAbsPath, rawBytes, createdAbsPaths);

  const variants: StoredImageVariant[] = [];
  const originalUrl = buildPublicImageUrl(env.publicBaseUrl, originalRelativePath);
  variants.push({
    kind: "original",
    mime: detectedMime,
    relativePath: originalRelativePath,
    publicUrl: originalUrl,
    width: width || null,
    height: height || null,
    sizeBytes: rawBytes.byteLength,
  });

  let defaultVariant: "webp" | "original" = "original";
  let url = originalUrl;
  let thumbnailUrl: string | null = null;

  try {
    if (detectedMime !== "image/gif") {
      const webpBuffer = await sharp(rawBytes).webp({ quality: env.webpQuality }).toBuffer();
      const webpRelativePath = path.join("webp", year, month, `${hash}.webp`).replace(/\\/g, "/");
      const webpAbsPath = resolveUnderRoot(env.imageRoot, webpRelativePath);
      await writeContentAddressedFile(webpAbsPath, webpBuffer, createdAbsPaths);

      const webpMeta = await sharp(webpBuffer).metadata();
      const webpUrl = buildPublicImageUrl(env.publicBaseUrl, webpRelativePath);
      variants.push({
        kind: "webp",
        mime: "image/webp",
        relativePath: webpRelativePath,
        publicUrl: webpUrl,
        width: webpMeta.width ?? width ?? null,
        height: webpMeta.height ?? height ?? null,
        sizeBytes: webpBuffer.byteLength,
      });

      const thumbBuffer = await sharp(webpBuffer).resize({ width: 640, withoutEnlargement: true }).toBuffer();
      const thumbRelativePath = path.join("thumbs", year, month, `${hash}.webp`).replace(/\\/g, "/");
      const thumbAbsPath = resolveUnderRoot(env.imageRoot, thumbRelativePath);
      await writeContentAddressedFile(thumbAbsPath, thumbBuffer, createdAbsPaths);
      const thumbMeta = await sharp(thumbBuffer).metadata();
      const thumbUrl = buildPublicImageUrl(env.publicBaseUrl, thumbRelativePath);
      thumbnailUrl = thumbUrl;
      variants.push({
        kind: "thumb",
        mime: "image/webp",
        relativePath: thumbRelativePath,
        publicUrl: thumbUrl,
        width: thumbMeta.width ?? null,
        height: thumbMeta.height ?? null,
        sizeBytes: thumbBuffer.byteLength,
      });

      defaultVariant = "webp";
      url = webpUrl;
    }
  } catch (error) {
    await removeCreatedFiles(createdAbsPaths);
    throw error;
  }

  return {
    id,
    displayName,
    width,
    height,
    sizeBytes: rawBytes.byteLength,
    mime: detectedMime,
    hash,
    url,
    originalUrl,
    thumbnailUrl,
    markdown: buildMarkdownImage(url, displayName),
    createdAt,
    defaultVariant,
    originalExt,
    variants,
  };
}

export function sanitizeDisplayName(input: string) {
  const trimmed = input.trim().replace(/[\\/<>:"|?*\u0000-\u001F]/g, "_");
  return trimmed.length > 0 ? trimmed.slice(0, 240) : "upload";
}

async function writeContentAddressedFile(absPath: string, data: Buffer, createdAbsPaths: string[]) {
  await mkdir(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.tmp-${process.pid}-${nanoid(8)}`;
  let linkedOrCreated = false;

  try {
    await writeFile(tmpPath, data);
    try {
      await link(tmpPath, absPath);
      linkedOrCreated = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === "EEXIST") {
        return;
      }
      if (code === "EPERM" || code === "ENOTSUP" || code === "EXDEV" || code === "EACCES") {
        try {
          await writeFile(absPath, data, { flag: "wx" });
          linkedOrCreated = true;
        } catch (fallbackError) {
          if ((fallbackError as NodeJS.ErrnoException | undefined)?.code === "EEXIST") {
            return;
          }
          throw fallbackError;
        }
      } else {
        throw error;
      }
    }
  } finally {
    await rm(tmpPath, { force: true });
  }

  if (linkedOrCreated) {
    createdAbsPaths.push(absPath);
  }
}

async function removeCreatedFiles(absPaths: string[]) {
  await Promise.all(absPaths.map((absPath) => rm(absPath, { force: true })));
}

export function resolveUnderRoot(root: string, relativePath: string) {
  const finalPath = path.resolve(root, relativePath);
  const normalizedRoot = path.resolve(root);
  const prefix = normalizedRoot.endsWith(path.sep) ? normalizedRoot : `${normalizedRoot}${path.sep}`;
  if (!finalPath.startsWith(prefix)) {
    throw new Error("UPLOAD_INVALID_PATH");
  }
  return finalPath;
}

function mimeToExt(mime: string) {
  switch (mime) {
    case "image/png":
      return "png";
    case "image/jpeg":
      return "jpg";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "bin";
  }
}

function detectMime(buffer: Buffer): string | null {
  if (buffer.length < 12) {
    return null;
  }

  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) {
    return "image/jpeg";
  }
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp";
  }
  if (buffer.subarray(0, 6).toString("ascii") === "GIF87a" || buffer.subarray(0, 6).toString("ascii") === "GIF89a") {
    return "image/gif";
  }
  return null;
}
