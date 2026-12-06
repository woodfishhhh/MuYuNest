import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { collectMarkdownFiles, scanImageUrls, type UrlClass, type UrlFinding } from "./report.js";

export type MigrationMode = "dry-run" | "write";

export interface MigrateImagesOptions {
  contentRoot: string;
  endpoint?: string;
  token?: string;
  source?: string;
  includeExternal?: boolean;
  manifestPath?: string;
  mode: MigrationMode;
  resolveUrl?: (sourceUrl: string, findingKind: UrlClass) => Promise<string>;
}

export interface MigrationEntry {
  from: string;
  kind: UrlClass;
  occurrences: number;
  status: "planned" | "migrated" | "failed";
  to: string | null;
  error: string | null;
}

export interface MigrationFileChange {
  file: string;
  replacements: number;
}

export interface MigrationResult {
  entries: MigrationEntry[];
  filesChanged: MigrationFileChange[];
  manifestPath: string;
  summary: {
    mode: MigrationMode;
    candidateCount: number;
    totalOccurrences: number;
    migratedCount: number;
    failedCount: number;
    changedFileCount: number;
    replacements: number;
  };
}

const MIME_TO_EXT: Record<string, string> = {
  "image/avif": ".avif",
  "image/gif": ".gif",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/svg+xml": ".svg",
  "image/webp": ".webp",
};

export async function migrateImages(options: MigrateImagesOptions): Promise<MigrationResult> {
  const candidateKinds = new Set<UrlClass>(
    options.includeExternal ? ["legacy-woodfish", "external"] : ["legacy-woodfish"],
  );
  const grouped = new Map<string, UrlFinding[]>();
  for (const item of (await scanImageUrls(options.contentRoot)).filter((f) =>
    candidateKinds.has(f.kind),
  )) {
    const list = grouped.get(item.url);
    if (list) list.push(item);
    else grouped.set(item.url, [item]);
  }

  const entries: MigrationEntry[] = [];
  const replacementMap = new Map<string, string>();

  for (const [sourceUrl, group] of grouped.entries()) {
    const kind = group[0]?.kind ?? "external";
    if (options.mode === "dry-run") {
      entries.push({
        error: null,
        from: sourceUrl,
        kind,
        occurrences: group.length,
        status: "planned",
        to: null,
      });
      continue;
    }
    try {
      const migratedUrl = options.resolveUrl
        ? await options.resolveUrl(sourceUrl, kind)
        : await uploadRemoteImage({
            endpoint: options.endpoint,
            source: options.source ?? "migration",
            token: options.token,
            url: sourceUrl,
          });
      replacementMap.set(sourceUrl, migratedUrl);
      entries.push({
        error: null,
        from: sourceUrl,
        kind,
        occurrences: group.length,
        status: "migrated",
        to: migratedUrl,
      });
    } catch (error) {
      entries.push({
        error: error instanceof Error ? error.message : String(error),
        from: sourceUrl,
        kind,
        occurrences: group.length,
        status: "failed",
        to: null,
      });
    }
  }

  const filesChanged: MigrationFileChange[] = [];
  if (options.mode === "write" && replacementMap.size > 0) {
    for (const file of await collectMarkdownFiles(options.contentRoot)) {
      const rewritten = rewriteImageUrls(await readFile(file, "utf8"), replacementMap);
      if (rewritten.replacements > 0) {
        await writeFile(file, rewritten.content, "utf8");
        filesChanged.push({ file, replacements: rewritten.replacements });
      }
    }
  }

  const manifestPath = path.resolve(
    options.manifestPath ?? path.join("docs", "muyu-image-migration-manifest.json"),
  );
  await mkdir(path.dirname(manifestPath), { recursive: true });
  await writeFile(
    manifestPath,
    `${JSON.stringify({ createdAt: new Date().toISOString(), mode: options.mode, contentRoot: path.resolve(options.contentRoot), entries, filesChanged }, null, 2)}\n`,
    "utf8",
  );

  return {
    entries,
    filesChanged,
    manifestPath,
    summary: {
      candidateCount: entries.length,
      changedFileCount: filesChanged.length,
      failedCount: entries.filter((i) => i.status === "failed").length,
      migratedCount: entries.filter((i) => i.status === "migrated").length,
      mode: options.mode,
      replacements: filesChanged.reduce((acc, i) => acc + i.replacements, 0),
      totalOccurrences: entries.reduce((acc, i) => acc + i.occurrences, 0),
    },
  };
}

export function rewriteImageUrls(content: string, replacements: ReadonlyMap<string, string>) {
  let replacementsCount = 0;
  let next = content.replace(/!\[[^\]]*]\(([^)]+)\)/g, (full, rawUrl: string) => {
    const resolved = replacements.get(rawUrl.trim());
    if (!resolved) return full;
    replacementsCount += 1;
    return full.replace(rawUrl, resolved);
  });
  next = next.replace(
    /(<img[^>]+src=["'])([^"']+)(["'][^>]*>)/gi,
    (_full, prefix: string, rawUrl: string, suffix: string) => {
      const resolved = replacements.get(rawUrl.trim());
      if (!resolved) return `${prefix}${rawUrl}${suffix}`;
      replacementsCount += 1;
      return `${prefix}${resolved}${suffix}`;
    },
  );
  return { content: next, replacements: replacementsCount };
}

async function uploadRemoteImage(options: {
  endpoint?: string;
  source: string;
  token?: string;
  url: string;
}) {
  if (!options.endpoint || !/^https?:\/\//i.test(options.endpoint))
    throw new Error("missing valid --endpoint for write mode");
  if (!options.token) throw new Error("missing --token for write mode");

  const remoteRes = await fetch(options.url);
  if (!remoteRes.ok) throw new Error(`failed to download source url (HTTP ${remoteRes.status})`);
  const mime = (remoteRes.headers.get("content-type") ?? "application/octet-stream")
    .split(";")[0]!
    .trim()
    .toLowerCase();
  if (!mime.startsWith("image/")) throw new Error(`source is not an image (${mime})`);

  const ext = MIME_TO_EXT[mime] ?? ".img";
  let fileName = `migrated${ext}`;
  try {
    const clean = decodeURIComponent(
      path.posix.basename(new URL(options.url).pathname) || "",
    ).trim();
    if (clean && clean !== "/" && clean !== ".")
      fileName = path.posix.extname(clean) ? clean : `${clean}${ext}`;
  } catch {
    /* default */
  }

  const form = new FormData();
  form.set(
    "file",
    new File([Buffer.from(await remoteRes.arrayBuffer())], fileName, { type: mime }),
  );
  form.set("source", options.source);

  const uploadRes = await fetch(`${options.endpoint.replace(/\/+$/g, "")}/api/upload`, {
    body: form,
    headers: { Authorization: `Bearer ${options.token}` },
    method: "POST",
  });
  if (!uploadRes.ok)
    throw new Error(
      `upload failed (HTTP ${uploadRes.status}): ${(await uploadRes.text()).slice(0, 500)}`,
    );
  const payload = (await uploadRes.json()) as { url?: string };
  if (!payload.url) throw new Error("upload response missing url");
  return payload.url;
}
