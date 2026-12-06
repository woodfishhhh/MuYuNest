import { createHash } from "node:crypto";
import http, { type IncomingHttpHeaders } from "node:http";
import https from "node:https";
import { copyFile, mkdir, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import matter from "gray-matter";
import MarkdownIt from "markdown-it";

const REMOTE_ASSET_DIR = "remote-assets";
const IMPORTED_ASSET_DIR = "imported-assets";
const CONTENT_ASSET_DIR = "content-assets";
const MAX_REMOTE_REDIRECTS = 5;
const MAX_REMOTE_ASSET_BYTES = 20 * 1024 * 1024;
const MAX_REMOTE_DOWNLOAD_ATTEMPTS = 3;
const OWNED_ASSET_HOSTS = new Set([
  "www.woodfishhhh.xyz",
  "woodfishhhh.xyz",
  "www.woodfish.site",
  "woodfish.site",
  "img.woodfish.site",
]);
const LOCAL_MIRROR_ENV = "VUECUBEBLOG_LOCAL_ASSET_MIRROR_DIRS";
const DEFAULT_LOCAL_MIRROR_RELATIVE_DIRS = [
  "public/content",
  "../Blog/public/images",
  "../Blog/images",
  "../Blog/source/images",
  "../3Dblog/public/images",
  "../3Dblog/public/content",
  "../3Dblog/.netlify/static/content",
  "../3Dblog/content/source/blog/source/images",
];
const CONTENT_TYPE_EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/svg+xml": ".svg",
  "image/avif": ".avif",
};

const insecureHttpsAgent = new https.Agent({ rejectUnauthorized: false });
const codeRangeParser = new MarkdownIt({
  breaks: false,
  html: true,
  linkify: false,
  typographer: false,
});
const remoteDirIndexCache = new Map<string, Promise<Map<string, string>>>();
let localMirrorAssetIndexPromise: Promise<Map<string, string[]>> | null = null;
let localMirrorAssetIndexKey = "";

type RemoteAssetDownload = { bytes: Buffer; contentType: string; finalUrl: string };
export interface LegacySlugSource {
  slug: string;
  title: string;
  date: string;
  rawMarkdown: string;
}
export interface CanonicalSlugOptions {
  title: string;
  date: string;
  rawMarkdown: string;
  sourceRelativePath: string;
  preferredSlug?: string;
  legacyIndex: ReadonlyMap<string, string>;
}
export interface CanonicalSlugResult {
  canonicalSlug: string;
  aliases: string[];
}
export interface RewriteMarkdownAssetOptions {
  sourceFilePath: string;
  canonicalSlug: string;
  publicDir: string;
  siteBasePath?: string;
  sourceProjectRoot?: string;
  reuseGeneratedAssets?: boolean;
}
export interface RewriteMarkdownAssetResult {
  markdown: string;
  warnings: string[];
}
export interface ResolveAssetReferenceOptions {
  sourceFilePath: string;
  publicDir: string;
  siteBasePath?: string;
  canonicalSlug?: string;
  sourceProjectRoot?: string;
  reuseGeneratedAssets?: boolean;
}

const sha1 = (value: string) => createHash("sha1").update(value).digest("hex");
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const uniqueStrings = (values: readonly string[]) =>
  Array.from(new Set(values.filter((v) => v.trim().length > 0)));
const slugifyAsciiStem = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
const shouldSkipAssetReference = (ref: string) => /^(?:\/\/|data:|mailto:|tel:|#)/.test(ref);
const safeDecode = (ref: string) => {
  try {
    return decodeURIComponent(ref);
  } catch {
    return ref;
  }
};
const fileExists = async (filePath: string) => {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
};
const isRemoteAssetReference = (ref: string) => {
  try {
    const p = new URL(ref).protocol;
    return p === "http:" || p === "https:";
  } catch {
    return false;
  }
};

export function normalizeMarkdownBody(rawMarkdown: string, title: string): string {
  const body = matter(rawMarkdown).content.trimStart();
  const match = body.match(/^#\s+(.+?)\r?\n+/);
  return match && match[1]!.trim() === title.trim()
    ? body.slice(match[0].length).trim()
    : body.trim();
}

const buildContentFingerprint = (title: string, date: string, rawMarkdown: string) =>
  sha1(`${title}\n${date}\n${normalizeMarkdownBody(rawMarkdown, title)}`);

export function buildLegacySlugIndex(entries: readonly LegacySlugSource[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const e of entries)
    index.set(buildContentFingerprint(e.title, e.date, e.rawMarkdown), e.slug);
  return index;
}

export function resolveCanonicalSlug(options: CanonicalSlugOptions): CanonicalSlugResult {
  const legacySlug = options.legacyIndex.get(
    buildContentFingerprint(options.title, options.date, options.rawMarkdown),
  );
  const portablePath = options.sourceRelativePath.replace(/\\/g, "/");
  const sourceStem = path.posix.basename(portablePath, path.posix.extname(portablePath));
  const preferredSlug = options.preferredSlug?.trim();

  if (preferredSlug) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(preferredSlug))
      throw new Error(`Invalid preferred slug: ${preferredSlug}`);
    return { canonicalSlug: preferredSlug, aliases: uniqueStrings([sourceStem, legacySlug ?? ""]) };
  }
  if (legacySlug) return { canonicalSlug: legacySlug, aliases: uniqueStrings([sourceStem]) };

  const asciiStem = slugifyAsciiStem(sourceStem) || slugifyAsciiStem(options.title) || "post";
  const shortHash = sha1(portablePath.replace(/\//g, "\\")).slice(0, 8);
  const posixSlug = `${asciiStem}-${sha1(portablePath).slice(0, 8)}`;
  return {
    canonicalSlug: `${asciiStem}-${shortHash}`,
    aliases: uniqueStrings([sourceStem, posixSlug]),
  };
}

function findCodeBlockRanges(markdown: string) {
  const lineStarts = Array.from(markdown.matchAll(/^.*(?:\r?\n|$)/gm), (m) => m.index ?? 0);
  const ranges: { start: number; end: number }[] = [];
  for (const token of codeRangeParser.parse(markdown, {})) {
    if ((token.type === "fence" || token.type === "code_block") && token.map) {
      ranges.push({
        start: lineStarts[token.map[0]] ?? 0,
        end: lineStarts[token.map[1]] ?? markdown.length,
      });
    }
  }
  return ranges;
}

function isOffsetInRanges(offset: number, ranges: readonly { start: number; end: number }[]) {
  return offset >= 0 && ranges.some((r) => offset >= r.start && offset < r.end);
}

export async function rewriteMarkdownAssetPaths(
  markdown: string,
  options: RewriteMarkdownAssetOptions,
): Promise<RewriteMarkdownAssetResult> {
  const warnings: string[] = [];
  let next = markdown;

  async function rewritePattern(
    pattern: RegExp,
    hasHint: boolean,
    extract: (m: RegExpMatchArray) => { raw: string; ref: string },
    apply: (full: string, raw: string, ref: string, url: string) => void,
  ) {
    if (!hasHint) return;
    const matches = Array.from(next.matchAll(pattern));
    if (matches.length === 0) return;
    const ranges = findCodeBlockRanges(next);
    for (const match of matches) {
      if (isOffsetInRanges(match.index ?? -1, ranges)) continue;
      const { raw, ref } = extract(match);
      if (shouldSkipAssetReference(ref)) continue;
      const rewrittenUrl = await resolveAssetReference(ref, options);
      if (!rewrittenUrl) {
        if (!isRemoteAssetReference(ref)) {
          const expected =
            (ref.startsWith("/")
              ? resolveProjectRootAssetPath(ref, options.sourceProjectRoot)
              : null) ??
            (path.isAbsolute(safeDecode(ref))
              ? safeDecode(ref)
              : path.resolve(path.dirname(options.sourceFilePath), safeDecode(ref)));
          throw new Error(
            `Missing local image for post ${options.canonicalSlug ?? "(unknown)"}: ${ref} -> ${expected}`,
          );
        }
        warnings.push(`Failed to localize remote asset: ${ref}`);
        continue;
      }
      apply(match[0], raw, ref, rewrittenUrl);
    }
  }

  await rewritePattern(
    /!\[[^\]]*\]\(([^)]+)\)/g,
    next.includes("!["),
    (m) => ({ raw: m[1]!, ref: m[1]!.trim() }),
    (full, raw, ref, url) => {
      const updated = full.replace(new RegExp(`\\(${escapeRegExp(raw)}\\)`), `(${url})`);
      next = updated !== full ? next.replace(full, updated) : next.replace(`(${ref})`, `(${url})`);
    },
  );

  await rewritePattern(
    /<img\b[^>]*?\bsrc=(["'])([^"']+)\1[^>]*>/gi,
    /<img\b/i.test(next),
    (m) => ({ raw: m[2] ?? "", ref: (m[2] ?? "").trim() }),
    (full, _raw, ref, url) => {
      next = next.replace(full, full.replace(new RegExp(escapeRegExp(ref), "g"), url));
    },
  );

  return { markdown: next, warnings };
}

function toSafeRelativeAssetPath(originalReference: string) {
  return (originalReference.replaceAll("\\", "/").split(/[?#]/)[0] ?? "")
    .split("/")
    .filter((s) => s && s !== ".")
    .map((s) => (s === ".." ? "__up__" : s))
    .join("/");
}

function resolveProjectRootAssetPath(reference: string, sourceProjectRoot?: string) {
  const rel = sourceProjectRoot
    ? reference.replaceAll("\\", "/").split(/[?#]/)[0]?.replace(/^\/+/, "")
    : "";
  return sourceProjectRoot && rel ? path.resolve(sourceProjectRoot, rel) : null;
}

function resolveSharedMyblogAssetPath(reference: string, sourceProjectRoot?: string) {
  if (!sourceProjectRoot || path.isAbsolute(reference) || reference.startsWith("/")) return null;
  const norm = safeDecode(reference).replaceAll("\\", "/").split(/[?#]/)[0];
  return norm ? path.resolve(sourceProjectRoot, "content", "source", "myblog", norm) : null;
}

async function copyAsset(src: string, targetPath: string, reuseGeneratedAssets: boolean) {
  if (!reuseGeneratedAssets || !(await fileExists(targetPath))) {
    await mkdir(path.dirname(targetPath), { recursive: true });
    await copyFile(src, targetPath);
  }
}

async function copyRelativeAsset(
  src: string,
  ref: string,
  publicDir: string,
  slug: string,
  siteBasePath?: string,
  reuse = false,
) {
  const safeRel = toSafeRelativeAssetPath(ref);
  await copyAsset(src, path.join(publicDir, CONTENT_ASSET_DIR, slug, ...safeRel.split("/")), reuse);
  return toPublicAssetUrl(siteBasePath, CONTENT_ASSET_DIR, slug, safeRel);
}

async function copyAbsoluteAsset(
  src: string,
  publicDir: string,
  siteBasePath?: string,
  reuse = false,
) {
  const fileName = `${sha1(src)}${path.extname(src) || ".bin"}`;
  await copyAsset(src, path.join(publicDir, IMPORTED_ASSET_DIR, fileName), reuse);
  return toPublicAssetUrl(siteBasePath, IMPORTED_ASSET_DIR, fileName);
}

export async function resolveAssetReference(
  reference: string,
  options: ResolveAssetReferenceOptions,
): Promise<string | null> {
  const ref = reference.trim();
  if (!ref || shouldSkipAssetReference(ref)) return null;
  const {
    publicDir,
    siteBasePath,
    canonicalSlug,
    sourceProjectRoot,
    reuseGeneratedAssets = false,
  } = options;

  if (isRemoteAssetReference(ref))
    return localizeRemoteAsset(
      ref,
      publicDir,
      siteBasePath,
      sourceProjectRoot,
      reuseGeneratedAssets,
    );

  const sourceDir = path.dirname(options.sourceFilePath);
  if (ref.startsWith("/")) {
    const projectRooted = resolveProjectRootAssetPath(ref, sourceProjectRoot);
    if (projectRooted && (await fileExists(projectRooted))) {
      return canonicalSlug
        ? copyRelativeAsset(
            projectRooted,
            ref,
            publicDir,
            canonicalSlug,
            siteBasePath,
            reuseGeneratedAssets,
          )
        : copyAbsoluteAsset(projectRooted, publicDir, siteBasePath, reuseGeneratedAssets);
    }
    const rootedAbs = path.resolve(sourceDir, ref);
    if (await fileExists(rootedAbs))
      return copyAbsoluteAsset(rootedAbs, publicDir, siteBasePath, reuseGeneratedAssets);
    return toSitePublicUrl(ref, siteBasePath);
  }

  const resolvedPath = path.isAbsolute(ref) ? ref : path.resolve(sourceDir, ref);
  if (!(await fileExists(resolvedPath))) {
    const sharedPath = resolveSharedMyblogAssetPath(ref, sourceProjectRoot);
    if (sharedPath && canonicalSlug && (await fileExists(sharedPath))) {
      return copyRelativeAsset(
        sharedPath,
        ref,
        publicDir,
        canonicalSlug,
        siteBasePath,
        reuseGeneratedAssets,
      );
    }
    return localizeMissingLocalAsset(ref, options);
  }

  if (path.isAbsolute(ref) || !canonicalSlug)
    return copyAbsoluteAsset(resolvedPath, publicDir, siteBasePath, reuseGeneratedAssets);
  return copyRelativeAsset(
    resolvedPath,
    ref,
    publicDir,
    canonicalSlug,
    siteBasePath,
    reuseGeneratedAssets,
  );
}

async function localizeMissingLocalAsset(reference: string, options: ResolveAssetReferenceOptions) {
  const {
    publicDir,
    siteBasePath,
    canonicalSlug,
    sourceProjectRoot,
    reuseGeneratedAssets = false,
  } = options;
  if (reuseGeneratedAssets && canonicalSlug) {
    const safeRel = toSafeRelativeAssetPath(reference);
    if (safeRel) {
      const root = path.join(publicDir, CONTENT_ASSET_DIR);
      const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
      for (const entry of entries
        .filter((e) => e.isDirectory())
        .sort((a, b) => a.name.localeCompare(b.name))) {
        if (await fileExists(path.join(root, entry.name, ...safeRel.split("/")))) {
          return toPublicAssetUrl(siteBasePath, CONTENT_ASSET_DIR, entry.name, safeRel);
        }
      }
    }
  }

  const mirrorSource = await resolveLocalMirrorSource(reference, sourceProjectRoot);
  if (mirrorSource) {
    return path.isAbsolute(reference) || /^[A-Za-z]:[\\/]/.test(reference) || !canonicalSlug
      ? copyAbsoluteAsset(mirrorSource, publicDir, siteBasePath, reuseGeneratedAssets)
      : copyRelativeAsset(
          mirrorSource,
          reference,
          publicDir,
          canonicalSlug,
          siteBasePath,
          reuseGeneratedAssets,
        );
  }

  const fileName = `${sha1(reference)}.svg`;
  const targetPath = path.join(publicDir, IMPORTED_ASSET_DIR, fileName);
  if (!(await fileExists(targetPath))) {
    const label = (path.basename(reference.replaceAll("\\", "/")) || "legacy local path")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540" role="img"><rect width="960" height="540" rx="28" fill="#111827"/><rect x="24" y="24" width="912" height="492" rx="22" fill="none" stroke="#64748b" stroke-width="2" stroke-dasharray="12 14"/><text x="480" y="252" text-anchor="middle" fill="#e5e7eb" font-family="Arial, sans-serif" font-size="34" font-weight="700">Image unavailable</text><text x="480" y="304" text-anchor="middle" fill="#94a3b8" font-family="Arial, sans-serif" font-size="20">${label}</text></svg>`;
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, svg, "utf8");
  }
  return toPublicAssetUrl(siteBasePath, IMPORTED_ASSET_DIR, fileName);
}

function getPathExtensionFromUrl(urlText: string) {
  try {
    const ext = path.extname(decodeURIComponent(new URL(urlText).pathname)).toLowerCase();
    return /^[.][a-z0-9]{1,8}$/i.test(ext) ? ext : "";
  } catch {
    return "";
  }
}

function getRemoteAssetIndex(remoteAssetsRoot: string): Promise<Map<string, string>> {
  let promise = remoteDirIndexCache.get(remoteAssetsRoot);
  if (!promise) {
    promise = readdir(remoteAssetsRoot, { withFileTypes: true })
      .then((entries) => {
        const index = new Map<string, string>();
        for (const entry of entries) {
          if (!entry.isFile()) continue;
          const dot = entry.name.indexOf(".");
          if (dot > 0) index.set(entry.name.slice(0, dot), entry.name);
        }
        return index;
      })
      .catch(() => new Map<string, string>());
    remoteDirIndexCache.set(remoteAssetsRoot, promise);
  }
  return promise;
}

export async function localizeRemoteAsset(
  reference: string,
  publicDir: string,
  siteBasePath?: string,
  sourceProjectRoot?: string,
  reuseGeneratedAssets = false,
): Promise<string | null> {
  if (!isRemoteAssetReference(reference)) return null;
  const parsed = new URL(reference);
  const knownExt = getPathExtensionFromUrl(reference);
  const baseName = sha1(reference);
  const remoteRoot = path.join(publicDir, REMOTE_ASSET_DIR);

  const index = await getRemoteAssetIndex(remoteRoot);
  let existing = index.get(baseName);
  if (
    !existing &&
    knownExt &&
    (await fileExists(path.join(remoteRoot, `${baseName}${knownExt}`)))
  ) {
    existing = `${baseName}${knownExt}`;
    index.set(baseName, existing);
  }
  if (existing) return toPublicAssetUrl(siteBasePath, REMOTE_ASSET_DIR, existing);

  const tryMirror = async () => {
    const src = await resolveLocalMirrorSource(reference, sourceProjectRoot);
    if (!src) return null;
    const ext = knownExt || path.extname(src).toLowerCase();
    const fileName = `${baseName}${/^[.][a-z0-9]{1,8}$/i.test(ext) ? ext : ".bin"}`;
    const target = path.join(remoteRoot, fileName);
    if (!(await fileExists(target))) {
      await mkdir(remoteRoot, { recursive: true });
      await copyFile(src, target);
      remoteDirIndexCache.delete(remoteRoot);
    }
    return toPublicAssetUrl(siteBasePath, REMOTE_ASSET_DIR, fileName);
  };

  if (OWNED_ASSET_HOSTS.has(parsed.hostname)) {
    const mirrored = await tryMirror();
    if (mirrored) return mirrored;
  }
  if (reuseGeneratedAssets) return toSitePublicUrl(reference, siteBasePath);

  const downloaded = await downloadRemoteAsset(reference);
  if (!downloaded) return tryMirror();

  const ext =
    knownExt ||
    getPathExtensionFromUrl(downloaded.finalUrl) ||
    CONTENT_TYPE_EXTENSIONS[downloaded.contentType] ||
    ".bin";
  const fileName = `${baseName}${ext}`;
  await mkdir(remoteRoot, { recursive: true });
  await writeFile(path.join(remoteRoot, fileName), downloaded.bytes);
  remoteDirIndexCache.delete(remoteRoot);
  return toPublicAssetUrl(siteBasePath, REMOTE_ASSET_DIR, fileName);
}

export function toSitePublicUrl(reference: string, siteBasePath?: string) {
  if (!reference) return "";
  if (
    shouldSkipAssetReference(reference) ||
    reference.startsWith("//") ||
    isRemoteAssetReference(reference) ||
    !reference.startsWith("/")
  )
    return reference;
  return toPublicAssetUrl(siteBasePath, reference);
}

function toPublicAssetUrl(siteBasePath: string | undefined, ...segments: string[]) {
  const trimmed = siteBasePath?.trim() ?? "";
  const base =
    !trimmed || trimmed === "/"
      ? "/"
      : `${trimmed.startsWith("/") ? "" : "/"}${trimmed}${trimmed.endsWith("/") ? "" : "/"}`;
  const clean = segments
    .map((s) => s.trim().replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
  if (!clean) return base;
  return base === "/" ? `/${clean}` : `${base}${clean}`;
}

async function resolveLocalMirrorSource(
  reference: string,
  sourceProjectRoot?: string,
): Promise<string | null> {
  let fileName: string;
  try {
    fileName = path.basename(decodeURIComponent(new URL(reference).pathname)).trim();
  } catch {
    fileName = path
      .basename(safeDecode(reference).replaceAll("\\", "/").split(/[?#]/)[0] ?? "")
      .trim();
  }
  if (!fileName) return null;

  const baseRoot = path.resolve(sourceProjectRoot ?? process.cwd());
  const fromEnv = (process.env[LOCAL_MIRROR_ENV] ?? "")
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (path.isAbsolute(s) ? path.resolve(s) : path.resolve(baseRoot, s)));
  const dirs = Array.from(
    new Set([
      ...fromEnv,
      ...DEFAULT_LOCAL_MIRROR_RELATIVE_DIRS.map((d) => path.resolve(baseRoot, d)),
    ]),
  );
  const key = `${sourceProjectRoot ?? "<cwd>"}|${dirs.join("|")}`;
  if (!localMirrorAssetIndexPromise || localMirrorAssetIndexKey !== key) {
    localMirrorAssetIndexKey = key;
    localMirrorAssetIndexPromise = buildLocalMirrorAssetIndex(dirs);
  }

  const candidates = (await localMirrorAssetIndexPromise).get(fileName.toLowerCase()) ?? [];
  const normRef =
    safeDecode(reference)
      .replaceAll("\\", "/")
      .split(/[?#]/)[0]
      ?.replace(/^\/+/, "")
      .toLowerCase() ?? "";
  const ordered = normRef
    ? [
        ...candidates.filter((c) =>
          (
            safeDecode(c)
              .replaceAll("\\", "/")
              .split(/[?#]/)[0]
              ?.replace(/^\/+/, "")
              .toLowerCase() ?? ""
          ).endsWith(`/${normRef}`),
        ),
        ...candidates,
      ]
    : candidates;
  for (const candidate of ordered) if (await fileExists(candidate)) return candidate;
  return null;
}

async function buildLocalMirrorAssetIndex(directories: string[]) {
  const index = new Map<string, string[]>();
  async function walk(dir: string) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) {
        const k = entry.name.toLowerCase();
        const list = index.get(k);
        if (list) list.push(full);
        else index.set(k, [full]);
      }
    }
  }
  for (const dir of directories) {
    if (
      await stat(dir)
        .then((s) => s.isDirectory())
        .catch(() => false)
    )
      await walk(dir);
  }
  return index;
}

async function downloadRemoteAsset(
  initialUrl: string,
  redirects = 0,
  attempt = 1,
): Promise<RemoteAssetDownload | null> {
  if (redirects > MAX_REMOTE_REDIRECTS) return null;
  const parsedUrl = new URL(initialUrl);
  const res = await new Promise<{ statusCode: number; headers: IncomingHttpHeaders; body: Buffer }>(
    (resolve, reject) => {
      const useHttps = parsedUrl.protocol === "https:";
      const req = (useHttps ? https : http).get(
        parsedUrl,
        {
          agent:
            useHttps && OWNED_ASSET_HOSTS.has(parsedUrl.hostname) ? insecureHttpsAgent : undefined,
          headers: { accept: "*/*", "user-agent": "VueCubeBlog-Asset-Localizer/1.0" },
        },
        (response) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          response.on("data", (chunk: Buffer) => {
            if ((bytes += chunk.length) > MAX_REMOTE_ASSET_BYTES)
              req.destroy(new Error(`Remote asset too large: ${parsedUrl}`));
            else chunks.push(chunk);
          });
          response.on("end", () =>
            resolve({
              statusCode: response.statusCode ?? 0,
              headers: response.headers,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on("error", reject);
      req.setTimeout(15_000, () => req.destroy(new Error(`Remote asset timeout: ${parsedUrl}`)));
    },
  ).catch(() => ({ statusCode: 0, headers: {} as IncomingHttpHeaders, body: Buffer.alloc(0) }));

  if (
    [301, 302, 303, 307, 308].includes(res.statusCode) &&
    typeof res.headers.location === "string"
  ) {
    return downloadRemoteAsset(new URL(res.headers.location, parsedUrl).toString(), redirects + 1);
  }
  if (res.statusCode < 200 || res.statusCode >= 300) {
    if (
      attempt < MAX_REMOTE_DOWNLOAD_ATTEMPTS &&
      (res.statusCode === 0 ||
        res.statusCode === 408 ||
        res.statusCode === 425 ||
        res.statusCode === 429 ||
        res.statusCode >= 500)
    ) {
      await new Promise((r) => setTimeout(r, attempt * 400));
      return downloadRemoteAsset(initialUrl, redirects, attempt + 1);
    }
    return null;
  }
  const ct =
    typeof res.headers["content-type"] === "string"
      ? res.headers["content-type"].split(";")[0]!.trim().toLowerCase()
      : "";
  return { bytes: res.body, contentType: ct, finalUrl: parsedUrl.toString() };
}
