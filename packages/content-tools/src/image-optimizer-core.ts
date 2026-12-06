import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import sharp from "sharp";

const SUPPORTED_RASTER_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const MIN_BYTES_TO_PROCESS = 16 * 1024;

export type OptimizeImageAssetStatus = "optimized" | "skipped" | "failed";

export interface OptimizeImageAssetResult {
  filePath: string;
  status: OptimizeImageAssetStatus;
  beforeBytes: number;
  afterBytes: number;
  savedBytes: number;
  reason?: "unsupported-format" | "below-threshold" | "not-smaller" | "error";
  errorMessage?: string;
}

export interface OptimizeImageBatchSummary {
  scannedCount: number;
  optimizedCount: number;
  skippedCount: number;
  failedCount: number;
  savedBytes: number;
  results: OptimizeImageAssetResult[];
}

export const isOptimizableImageAsset = (filePath: string) =>
  SUPPORTED_RASTER_EXTENSIONS.has(path.extname(filePath).toLowerCase());

export async function collectImageAssetFiles(rootDir: string): Promise<string[]> {
  if (
    !(await stat(rootDir)
      .then((s) => s.isDirectory())
      .catch(() => false))
  )
    return [];
  const files: string[] = [];
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  await walk(rootDir);
  return files.sort((a, b) => a.localeCompare(b));
}

export async function optimizeImageAsset(filePath: string): Promise<OptimizeImageAssetResult> {
  const ext = path.extname(filePath).toLowerCase();
  if (!SUPPORTED_RASTER_EXTENSIONS.has(ext)) {
    return {
      filePath,
      status: "skipped",
      beforeBytes: 0,
      afterBytes: 0,
      savedBytes: 0,
      reason: "unsupported-format",
    };
  }
  const original = await readFile(filePath);
  const beforeBytes = original.byteLength;
  if (beforeBytes < MIN_BYTES_TO_PROCESS) {
    return {
      filePath,
      status: "skipped",
      beforeBytes,
      afterBytes: beforeBytes,
      savedBytes: 0,
      reason: "below-threshold",
    };
  }
  try {
    const image = sharp(original, { animated: false, limitInputPixels: false }).rotate();
    const optimized = await (
      ext === ".png"
        ? image.png({ compressionLevel: 9, palette: true, effort: 10, quality: 90 })
        : ext === ".jpg" || ext === ".jpeg"
          ? image.jpeg({ quality: 82, mozjpeg: true })
          : image.webp({ quality: 80, effort: 6 })
    ).toBuffer();
    if (optimized.byteLength >= beforeBytes) {
      return {
        filePath,
        status: "skipped",
        beforeBytes,
        afterBytes: beforeBytes,
        savedBytes: 0,
        reason: "not-smaller",
      };
    }
    await writeFile(filePath, optimized);
    return {
      filePath,
      status: "optimized",
      beforeBytes,
      afterBytes: optimized.byteLength,
      savedBytes: beforeBytes - optimized.byteLength,
    };
  } catch (error) {
    return {
      filePath,
      status: "failed",
      beforeBytes,
      afterBytes: beforeBytes,
      savedBytes: 0,
      reason: "error",
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function optimizeImageAssets(rootDirs: string[]): Promise<OptimizeImageBatchSummary> {
  const files = (await Promise.all(rootDirs.map(collectImageAssetFiles))).flat();
  const results = await Promise.all(files.map(optimizeImageAsset));
  return {
    scannedCount: results.length,
    optimizedCount: results.filter((r) => r.status === "optimized").length,
    skippedCount: results.filter((r) => r.status === "skipped").length,
    failedCount: results.filter((r) => r.status === "failed").length,
    savedBytes: results.reduce((sum, r) => sum + r.savedBytes, 0),
    results,
  };
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
