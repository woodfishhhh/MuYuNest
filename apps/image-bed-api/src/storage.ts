import crypto from "node:crypto";
import { link, mkdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  buildMarkdownImage,
  buildPublicImageUrl,
  type ImageVariantKind,
} from "@woodfish-nest/shared";
import { nanoid } from "nanoid";
import sharp from "sharp";

import type { AppEnv } from "./env.js";

const MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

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
  webpSizeBytes: number | null;
  markdown: string;
  createdAt: string;
  defaultVariant: "webp" | "original";
  originalExt: string;
  variants: StoredImageVariant[];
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

export const isValidSha256Hex = (value: string) => SHA256_HEX_RE.test(value);

export const isAllowedImageMime = (mime: string) => mime in MIME_TO_EXT;

export function sanitizeDisplayName(input: string) {
  const trimmed = input.trim().replace(/[\\/<>:"|?*\u0000-\u001f]/g, "_");
  return trimmed.length > 0 ? trimmed.slice(0, 240) : "upload";
}

export async function prepareUploadedFile(input: {
  file: File;
  displayName?: string;
}): Promise<PreparedUpload> {
  const displayName = sanitizeDisplayName(input.displayName || input.file.name || "upload");
  const rawBytes = Buffer.from(await input.file.arrayBuffer());
  const detectedMime = detectMime(rawBytes);
  if (!detectedMime || !(detectedMime in MIME_TO_EXT)) {
    throw new Error("UPLOAD_UNSUPPORTED_TYPE");
  }

  const metadata = await sharp(rawBytes, { animated: detectedMime === "image/gif" }).metadata();
  const hash = crypto.createHash("sha256").update(rawBytes).digest("hex");
  const now = new Date();

  return {
    displayName,
    rawBytes,
    detectedMime,
    hash,
    now,
    year: String(now.getUTCFullYear()),
    month: String(now.getUTCMonth() + 1).padStart(2, "0"),
    contentKey: hash,
    width: metadata.width ?? 0,
    height: metadata.height ?? 0,
  };
}

export async function storeUploadedFile(
  env: AppEnv,
  input: { file: File; displayName?: string } | PreparedUpload,
): Promise<StoredImageResult> {
  const prepared = "contentKey" in input ? input : await prepareUploadedFile(input);
  const { displayName, rawBytes, detectedMime, hash, now, year, month, width, height } = prepared;
  const id = `img_${nanoid(12)}`;
  const createdAt = now.toISOString();
  const createdAbsPaths: string[] = [];
  const originalExt = MIME_TO_EXT[detectedMime] ?? "bin";
  const originalRel = `original/${year}/${month}/${hash}.${originalExt}`;
  const originalUrl = buildPublicImageUrl(env.publicBaseUrl, originalRel);

  const variants: StoredImageVariant[] = [
    {
      kind: "original",
      mime: detectedMime,
      relativePath: originalRel,
      publicUrl: originalUrl,
      width: width || null,
      height: height || null,
      sizeBytes: rawBytes.byteLength,
    },
  ];

  let defaultVariant: "webp" | "original" = "original";
  let url = originalUrl;
  let thumbnailUrl: string | null = null;
  let webpSizeBytes: number | null = null;

  try {
    if (detectedMime === "image/gif") {
      await writeContentAddressedFile(
        resolveUnderRoot(env.imageRoot, originalRel),
        rawBytes,
        createdAbsPaths,
      );
    } else {
      const pipeline = sharp(rawBytes);
      const webpOpts = { quality: env.webpQuality, effort: 3 };
      const [webpOut, thumbOut] = await Promise.all([
        pipeline.clone().webp(webpOpts).toBuffer({ resolveWithObject: true }),
        pipeline
          .clone()
          .resize({ width: 640, withoutEnlargement: true })
          .webp(webpOpts)
          .toBuffer({ resolveWithObject: true }),
      ]);

      const webpRel = `webp/${year}/${month}/${hash}.webp`;
      const thumbRel = `thumbs/${year}/${month}/${hash}.webp`;
      await Promise.all([
        writeContentAddressedFile(
          resolveUnderRoot(env.imageRoot, originalRel),
          rawBytes,
          createdAbsPaths,
        ),
        writeContentAddressedFile(
          resolveUnderRoot(env.imageRoot, webpRel),
          webpOut.data,
          createdAbsPaths,
        ),
        writeContentAddressedFile(
          resolveUnderRoot(env.imageRoot, thumbRel),
          thumbOut.data,
          createdAbsPaths,
        ),
      ]);

      url = buildPublicImageUrl(env.publicBaseUrl, webpRel);
      thumbnailUrl = buildPublicImageUrl(env.publicBaseUrl, thumbRel);
      webpSizeBytes = webpOut.info.size;
      defaultVariant = "webp";

      variants.push(
        {
          kind: "webp",
          mime: "image/webp",
          relativePath: webpRel,
          publicUrl: url,
          width: webpOut.info.width || width || null,
          height: webpOut.info.height || height || null,
          sizeBytes: webpOut.info.size,
        },
        {
          kind: "thumb",
          mime: "image/webp",
          relativePath: thumbRel,
          publicUrl: thumbnailUrl,
          width: thumbOut.info.width || null,
          height: thumbOut.info.height || null,
          sizeBytes: thumbOut.info.size,
        },
      );
    }
  } catch (error) {
    await Promise.all(createdAbsPaths.map((absPath) => rm(absPath, { force: true })));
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
    webpSizeBytes,
    markdown: buildMarkdownImage(url, displayName),
    createdAt,
    defaultVariant,
    originalExt,
    variants,
  };
}

export async function verifyFilesExist(env: AppEnv, relativePaths: string[]): Promise<boolean> {
  if (relativePaths.length === 0) {
    return false;
  }
  try {
    const results = await Promise.all(
      relativePaths.map(async (rel) => (await stat(resolveUnderRoot(env.imageRoot, rel))).isFile()),
    );
    return results.every(Boolean);
  } catch {
    return false;
  }
}

export async function unlinkUnderRoot(
  env: AppEnv,
  relativePaths: string[],
  onWarn?: (rel: string, error: unknown) => void,
): Promise<number> {
  let removed = 0;
  await Promise.all(
    relativePaths.map(async (rel) => {
      try {
        await rm(resolveUnderRoot(env.imageRoot, rel));
        removed += 1;
      } catch (error) {
        if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
          onWarn?.(rel, error);
        }
      }
    }),
  );
  return removed;
}

async function writeContentAddressedFile(absPath: string, data: Buffer, createdAbsPaths: string[]) {
  await mkdir(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.tmp-${process.pid}-${nanoid(8)}`;
  let created = false;
  try {
    await writeFile(tmpPath, data);
    try {
      await link(tmpPath, absPath);
      created = true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === "EEXIST") {
        return;
      }
      if (code === "EPERM" || code === "ENOTSUP" || code === "EXDEV" || code === "EACCES") {
        try {
          await writeFile(absPath, data, { flag: "wx" });
          created = true;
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
  if (created) {
    createdAbsPaths.push(absPath);
  }
}

function isUnsafeSyntax(candidate: string) {
  return (
    candidate.length === 0 ||
    /[\u0000-\u001f]/.test(candidate) ||
    candidate.startsWith("/") ||
    candidate.startsWith("\\") ||
    candidate.includes(":") ||
    path.isAbsolute(candidate) ||
    path.win32.isAbsolute(candidate) ||
    path.posix.isAbsolute(candidate) ||
    candidate.split(/[\\/]+/).some((seg) => seg === "." || seg === "..")
  );
}

function tryDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function resolveUnderRoot(root: string, relativePath: string) {
  if (typeof relativePath !== "string" || relativePath.trim().length === 0) {
    throw new Error("UPLOAD_INVALID_PATH");
  }
  const once = tryDecode(relativePath);
  const twice = tryDecode(once);
  if (isUnsafeSyntax(relativePath) || isUnsafeSyntax(once) || isUnsafeSyntax(twice)) {
    throw new Error("UPLOAD_INVALID_PATH");
  }

  const normalizedRoot = path.resolve(root);
  const finalPath = path.resolve(normalizedRoot, relativePath);
  const rel = path.relative(normalizedRoot, finalPath);
  const prefix = normalizedRoot.endsWith(path.sep)
    ? normalizedRoot
    : `${normalizedRoot}${path.sep}`;

  if (
    rel.length === 0 ||
    rel === "." ||
    path.isAbsolute(rel) ||
    rel.split(/[\\/]+/).some((seg) => seg === "" || seg === "." || seg === "..") ||
    !finalPath.startsWith(prefix) ||
    (process.platform === "win32" && !finalPath.toLowerCase().startsWith(prefix.toLowerCase()))
  ) {
    throw new Error("UPLOAD_INVALID_PATH");
  }
  return finalPath;
}

function detectMime(buf: Buffer): string | null {
  if (buf.length < 12) {
    return null;
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") {
    return "image/webp";
  }
  const gif = buf.toString("ascii", 0, 6);
  return gif === "GIF87a" || gif === "GIF89a" ? "image/gif" : null;
}
