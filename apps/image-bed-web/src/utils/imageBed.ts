import type { ImageRecord, ImageVariantKind } from "@woodfish-nest/shared";

export function formatBytes(bytes: number | null | undefined) {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB"];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / 1024 ** exp;
  return `${val >= 10 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDate(value: string | null) {
  return value ? new Date(value).toLocaleString() : "-";
}

export function formatSavings(originalBytes: number, webpBytes: number | null | undefined) {
  if (!webpBytes || originalBytes <= 0 || webpBytes >= originalBytes) {
    return null;
  }
  const pct = ((originalBytes - webpBytes) / originalBytes) * 100;
  return `省 ${pct.toFixed(1)}%`;
}

export async function computeSha256Hex(file: File): Promise<string | null> {
  if (!globalThis.crypto?.subtle) {
    return null;
  }
  try {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return null;
  }
}

export function getImageVariant(image: ImageRecord, kind: ImageVariantKind) {
  return image.variants.find((variant) => variant.kind === kind) ?? null;
}

export function getImageDisplayUrl(image: ImageRecord) {
  return (
    getImageVariant(image, image.defaultVariant)?.publicUrl ?? image.variants[0]?.publicUrl ?? ""
  );
}

export function getImageThumbUrl(image: ImageRecord) {
  return getImageVariant(image, "thumb")?.publicUrl ?? getImageDisplayUrl(image);
}

export function getImageWebpSize(image: ImageRecord) {
  return getImageVariant(image, "webp")?.sizeBytes ?? null;
}

export function buildMarkdownSnippet(alt: string, url: string) {
  return `![${alt}](${url})`;
}

function escapeHtmlAttr(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function buildHtmlSnippet(alt: string, url: string) {
  return `<img src="${escapeHtmlAttr(url)}" alt="${escapeHtmlAttr(alt)}" loading="lazy" />`;
}

export function formatError(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
