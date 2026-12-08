import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import matter from "gray-matter";
import yaml from "js-yaml";
import MarkdownIt from "markdown-it";

import {
  getFriendLinkStatusPath,
  normalizeFriendLinkUrl,
  readFriendLinkStatus,
} from "./friend-link-status.js";
import {
  buildLegacySlugIndex,
  normalizeMarkdownBody,
  resolveAssetReference,
  resolveCanonicalSlug,
  rewriteMarkdownAssetPaths,
  toSitePublicUrl,
} from "./generator-core.js";
import type { RenderDiagnostic } from "./markdown-renderer.js";

let renderModulePromise: Promise<typeof import("./markdown-renderer.js")> | null = null;
const loadMarkdownRenderer = () => (renderModulePromise ??= import("./markdown-renderer.js"));

export interface GeneratedPostIndexEntry {
  canonicalSlug: string;
  aliases: string[];
  title: string;
  publishedAt: string;
  publishedLabel: string;
  excerpt: string;
  type: string;
  searchText?: string;
  readingMinutes: number;
  coverImage: string | null;
  categories: string[];
  tags: string[];
}

export interface GeneratedTocItem {
  id: string;
  level: 2 | 3 | 4;
  text: string;
  html?: string;
}
export interface GeneratedPostArticle extends GeneratedPostIndexEntry {
  html: string;
  toc: GeneratedTocItem[];
}

export interface GeneratedAuthorProfile {
  name: string;
  title: string;
  heroImage: string;
  postsCount: number;
  tagsCount: number;
  categoriesCount: number;
  skills: { title: string; color: string; img: string; officialUrl: string }[];
  poem: { title: string; author: string; lines: string[] };
  oneself: { location: string; birthDate: string; university: string; major: string };
  tenyear: { tips: string; title: string; text: string; start: string; end: string };
  contacts: {
    github: string;
    bilibili: string;
    qq: string;
    wechat: string;
    email: string;
    douyin: string;
  };
}

export interface GeneratedFriendLink {
  name: string;
  link: string;
  avatar?: string;
  descr?: string;
  className?: string;
  offline?: boolean;
}
export interface SiteContentBuildResult {
  renderDiagnostics: RenderDiagnostic[];
  postIndex: GeneratedPostIndexEntry[];
  postSearch: Record<string, string>;
  postsBySlug: Record<string, GeneratedPostArticle>;
  author: GeneratedAuthorProfile;
  friendLinks: GeneratedFriendLink[];
}
export interface BuildSiteContentOptions {
  contentRoot?: string;
  sourceProjectRoot: string;
  targetPublicDir?: string;
  siteBasePath?: string;
  reuseGeneratedAssets?: boolean;
  cacheFilePath?: string;
}

interface CachedArticleRender {
  excerpt: string;
  html: string;
  readingMinutes: number;
  searchText: string;
  toc: GeneratedTocItem[];
  diagnostics: RenderDiagnostic[];
}

let renderFingerprintPromise: Promise<string> | null = null;

function getRenderCacheFingerprint(): Promise<string> {
  if (!renderFingerprintPromise) {
    renderFingerprintPromise = (async () => {
      const currentFile = fileURLToPath(import.meta.url);
      const currentDir = path.dirname(currentFile);
      const ext = path.extname(currentFile);
      const inputs = [
        currentFile,
        path.join(currentDir, `markdown-renderer${ext}`),
        path.join(currentDir, `render-sanitizer${ext}`),
        path.resolve(currentDir, "..", "..", "package.json"),
      ];
      const hash = createHash("sha256");
      const contents = await Promise.all(inputs.map((file) => safeReadFile(file)));
      for (const content of contents) {
        hash.update(content);
        hash.update("\0");
      }
      return hash.digest("hex").slice(0, 16);
    })();
  }
  return renderFingerprintPromise;
}

const excerptMd = new MarkdownIt({ html: true });
const cjkCharPattern = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const dateFormatter = new Intl.DateTimeFormat("en", {
  day: "2-digit",
  month: "short",
  timeZone: "UTC",
  year: "numeric",
});
const timestampPattern = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/;
const validAliasSlugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const safeReadFile = (filePath: string) => readFile(filePath, "utf8").catch(() => "");
const fileExists = (filePath: string) =>
  stat(filePath)
    .then((s) => s.isFile())
    .catch(() => false);

export function readString(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return value instanceof Date ? value.toISOString() : "";
}

export const toStringArray = (value: unknown) =>
  Array.isArray(value) ? value.map(readString).filter(Boolean) : [];

function parseDateValue(value: string): Date | null {
  const m = value.match(timestampPattern);
  if (m)
    return new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const toIsoDate = (value: string) =>
  (parseDateValue(value) ?? new Date("2026-01-01T00:00:00.000Z")).toISOString();
const formatPublishedDate = (value: string) => {
  const d = parseDateValue(value);
  return d ? dateFormatter.format(d) : value;
};

export function stripFencedCodeBlocks(markdown: string) {
  const output: string[] = [];
  let fence: { marker: "`" | "~"; length: number } | null = null;
  for (const line of markdown.split(/\r?\n/)) {
    if (!fence) {
      const open = line.match(/^[ \t]*(`{3,}|~{3,})/);
      if (!open) {
        output.push(line);
        continue;
      }
      fence = { marker: open[1]![0] as "`" | "~", length: open[1]!.length };
      output.push("");
      continue;
    }
    const close = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
    if (close && close[1]![0] === fence.marker && close[1]!.length >= fence.length) {
      fence = null;
      output.push("");
    }
  }
  return output.join("\n");
}

export function createExcerpt(markdown: string, title: string) {
  const tokens = excerptMd.parse(markdown, {});
  let plainText: string | undefined;
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i]!.type !== "paragraph_open" || tokens[i + 1]?.type !== "inline") continue;
    const candidate = tokens[i + 1]!.content.replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
      .replace(/<img\b[^>]*>/gi, " ")
      .replace(/<[^>]+>/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/[*_]{1,2}(.*?)[*_]{1,2}/g, "$1")
      .replace(/`([^`]+)`/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
    if (candidate && !/^\[toc\]$/i.test(candidate)) {
      plainText = candidate;
      break;
    }
  }
  const text = plainText ?? `A deep dive into ${title}.`;
  return `${text.slice(0, 150)}${text.length > 150 ? "..." : ""}`;
}

export function toSearchablePlainText(markdown: string) {
  return stripFencedCodeBlocks(markdown)
    .replace(/`[^`]+`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, " $1 ")
    .replace(/<[^>]+>/g, " ")
    .replace(/[#>*_~-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function createSearchTextFromPlain(opts: {
  title: string;
  type: string;
  categories: string[];
  tags: string[];
  plainText: string;
}) {
  return [opts.title, opts.type, opts.categories.join(" "), opts.tags.join(" "), opts.plainText]
    .map((p) => p.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export const createSearchText = (opts: {
  title: string;
  type: string;
  categories: string[];
  tags: string[];
  markdown: string;
}) => createSearchTextFromPlain({ ...opts, plainText: toSearchablePlainText(opts.markdown) });

function estimateReadingMinutesFromPlain(plainText: string) {
  if (!plainText) return 1;
  const cjkCount = (plainText.match(cjkCharPattern) ?? []).length;
  const wordCount = plainText.replace(cjkCharPattern, " ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil((cjkCount + wordCount) / 220));
}

export const estimateReadingMinutes = (markdown: string) =>
  estimateReadingMinutesFromPlain(toSearchablePlainText(markdown));

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        results[idx] = await worker(items[idx]!, idx);
      }
    }),
  );
  return results;
}

async function collectMarkdownFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && full.endsWith(".md")) files.push(full);
    }
  }
  await walk(root).catch(() => undefined);
  return files;
}

async function resolveContentAssetValue(
  rawValue: string,
  options: {
    sourceFilePath: string;
    targetPublicDir: string;
    siteBasePath?: string;
    canonicalSlug?: string;
    sourceProjectRoot?: string;
    reuseGeneratedAssets?: boolean;
  },
) {
  if (!rawValue) return options.canonicalSlug ? null : "";
  const resolved = await resolveAssetReference(rawValue, {
    sourceFilePath: options.sourceFilePath,
    publicDir: options.targetPublicDir,
    siteBasePath: options.siteBasePath,
    canonicalSlug: options.canonicalSlug,
    sourceProjectRoot: options.sourceProjectRoot,
    reuseGeneratedAssets: options.reuseGeneratedAssets,
  });
  if (resolved) return resolved;
  const normalized = toSitePublicUrl(rawValue, options.siteBasePath);
  return normalized !== rawValue ? normalized : options.canonicalSlug ? null : rawValue;
}

function stripSiteBasePath(reference: string) {
  const target = (() => {
    try {
      return new URL(reference, "https://local.invalid").pathname;
    } catch {
      return reference;
    }
  })();
  return target.match(/\/(?:remote-assets|content-assets|imported-assets)\/.+$/)?.[0] ?? target;
}

async function assertReferencedArticleAssetsExist(opts: {
  articleHtml: string;
  coverImage: string | null;
  publicDir: string;
  slug: string;
  fileExistsCache: Map<string, boolean>;
}) {
  const refs = [
    ...Array.from(
      opts.articleHtml.matchAll(/<img\b[^>]*?\bsrc=(["'])([^"']+)\1/gi),
      (m) => m[2] ?? "",
    ),
    opts.coverImage ?? "",
  ].filter((ref) => /^\/(?:remote|content|imported)-assets\//.test(stripSiteBasePath(ref)));

  const missing: string[] = [];
  for (const ref of refs) {
    const expected = path.join(
      opts.publicDir,
      ...stripSiteBasePath(ref).replace(/^\/+/, "").split("/"),
    );
    let exists = opts.fileExistsCache.get(expected);
    if (exists === undefined) {
      exists = await fileExists(expected);
      opts.fileExistsCache.set(expected, exists);
    }
    if (!exists) missing.push(`${ref} -> ${expected}`);
  }
  if (missing.length > 0)
    throw new Error(
      `Post "${opts.slug}" references missing generated image(s): ${missing.join(", ")}`,
    );
}

async function buildAuthorProfile(options: {
  aboutPath: string;
  configPath: string;
  posts: GeneratedPostIndexEntry[];
  targetPublicDir: string;
  siteBasePath?: string;
  reuseGeneratedAssets?: boolean;
}): Promise<GeneratedAuthorProfile> {
  const tagsSet = new Set<string>(),
    categoriesSet = new Set<string>();
  for (const post of options.posts) {
    post.tags.forEach((t) => tagsSet.add(t));
    post.categories.forEach((c) => categoriesSet.add(c));
  }
  const [configText, aboutText] = await Promise.all([
    safeReadFile(options.configPath),
    safeReadFile(options.aboutPath),
  ]);
  const configData = (yaml.load(configText) as { author?: unknown } | undefined) ?? {};
  const about = (yaml.load(aboutText) as Record<string, any> | undefined) ?? {};
  const assetOpts = {
    sourceFilePath: options.aboutPath,
    targetPublicDir: options.targetPublicDir,
    siteBasePath: options.siteBasePath,
    reuseGeneratedAssets: options.reuseGeneratedAssets,
  };
  const rawHero = readString(about.hero?.image) || readString(about.authorinfo?.image);
  const rawSkills = Array.isArray(about.skills?.tags) ? about.skills.tags : [];

  const [heroImage, skills] = await Promise.all([
    resolveContentAssetValue(rawHero, assetOpts).then((v) => v ?? ""),
    Promise.all(
      rawSkills.map(async (item: unknown) => {
        const rec =
          typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
        const title = readString(rec?.title);
        if (!title) return null;
        const img = readString(rec?.img)
          ? ((await resolveContentAssetValue(readString(rec?.img), assetOpts)) ?? "")
          : "";
        return {
          title,
          color: readString(rec?.color),
          img,
          officialUrl: readString(rec?.officialUrl),
        };
      }),
    ).then((list) =>
      list.filter(
        (s): s is { title: string; color: string; img: string; officialUrl: string } => s !== null,
      ),
    ),
  ]);

  const poem = about.poem || {},
    oneself = about.oneself || {},
    tenyear = about.tenyear || {},
    contacts = about.contacts || {};
  return {
    name: readString(about.contentinfo?.name) || readString(configData.author) || "Woodfish",
    title: readString(about.contentinfo?.title) || "Developer",
    heroImage,
    postsCount: options.posts.length,
    tagsCount: tagsSet.size,
    categoriesCount: categoriesSet.size,
    skills,
    poem: {
      title: readString(poem.title),
      author: readString(poem.author) || readString(about.contentinfo?.name),
      lines: toStringArray(poem.lines),
    },
    oneself: {
      location: readString(oneself.location),
      birthDate: readString(oneself.birthDate) || readString(oneself.birthYear),
      university: readString(oneself.university),
      major: readString(oneself.major),
    },
    tenyear: {
      tips: readString(tenyear.tips),
      title: readString(tenyear.title),
      text: readString(tenyear.text),
      start: readString(tenyear.start),
      end: readString(tenyear.end),
    },
    contacts: {
      github: readString(contacts.github),
      bilibili: readString(contacts.bilibili),
      qq: readString(contacts.qq),
      wechat: readString(contacts.wechat),
      email: readString(contacts.email),
      douyin: readString(contacts.douyin),
    },
  };
}

async function readFriendLinks(
  linkPath: string,
  targetPublicDir: string,
  siteBasePath?: string,
  reuseGeneratedAssets?: boolean,
  statusPath = getFriendLinkStatusPath(linkPath),
): Promise<GeneratedFriendLink[]> {
  const [raw, offlineLinks] = await Promise.all([
    safeReadFile(linkPath),
    readFriendLinkStatus(statusPath),
  ]);
  const data = (yaml.load(raw) as { links?: unknown } | undefined) ?? {};
  const result: GeneratedFriendLink[] = [];
  for (const group of Array.isArray(data.links) ? data.links : []) {
    const g =
      typeof group === "object" && group !== null
        ? (group as { class_name?: unknown; link_list?: unknown })
        : null;
    const className = readString(g?.class_name) || undefined;
    for (const item of Array.isArray(g?.link_list) ? g.link_list : []) {
      const rec =
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
      const name = readString(rec?.name),
        link = readString(rec?.link);
      if (!name || !link) continue;
      const rawAvatar = readString(rec?.avatar);
      const avatar = rawAvatar
        ? ((await resolveContentAssetValue(rawAvatar, {
            sourceFilePath: linkPath,
            targetPublicDir,
            siteBasePath,
            reuseGeneratedAssets,
          })) ?? undefined)
        : undefined;
      result.push({
        name,
        link,
        avatar,
        descr: readString(rec?.descr) || undefined,
        className,
        ...(offlineLinks.has(normalizeFriendLinkUrl(link)) ? { offline: true } : {}),
      });
    }
  }
  return result;
}

export async function buildSiteContent(
  options: BuildSiteContentOptions,
): Promise<SiteContentBuildResult> {
  const { sourceProjectRoot, siteBasePath, reuseGeneratedAssets = false } = options;
  const contentRoot = options.contentRoot ?? path.join(sourceProjectRoot, "content");
  const myblogRoot = path.join(contentRoot, "source", "myblog");
  const legacyPostsRoot = path.join(contentRoot, "posts");
  const aboutPath = path.join(contentRoot, "source", "blog", "source", "_data", "about.yml");
  const linkPath = path.join(contentRoot, "source", "blog", "source", "_data", "link.yml");
  const configPath = path.join(contentRoot, "source", "blog", "_config.yml");
  const targetPublicDir = options.targetPublicDir ?? path.join(sourceProjectRoot, "public");

  const [legacyEntries, markdownFiles, rawCache, renderFingerprint] = await Promise.all([
    readdir(legacyPostsRoot, { withFileTypes: true })
      .then((dirs) =>
        Promise.all(
          dirs
            .filter((d) => d.isDirectory())
            .map(async (d) => {
              const rawMarkdown = await readFile(
                path.join(legacyPostsRoot, d.name, "index.md"),
                "utf8",
              );
              const parsed = matter(rawMarkdown);
              return {
                slug: d.name,
                title: readString(parsed.data.title) || d.name,
                date: readString(parsed.data.date) || "2026-01-01 00:00:00",
                rawMarkdown,
              };
            }),
        ),
      )
      .catch(() => []),
    collectMarkdownFiles(myblogRoot),
    options.cacheFilePath
      ? readFile(options.cacheFilePath, "utf8")
          .then((raw) => {
            const p = JSON.parse(raw) as unknown;
            return p && typeof p === "object" ? (p as Record<string, CachedArticleRender>) : {};
          })
          .catch(() => ({}) as Record<string, CachedArticleRender>)
      : Promise.resolve<Record<string, CachedArticleRender>>({}),
    options.cacheFilePath ? getRenderCacheFingerprint() : Promise.resolve(""),
  ]);

  const legacyIndex = buildLegacySlugIndex(legacyEntries);
  const fileExistsCache = new Map<string, boolean>();
  const nextCache: Record<string, CachedArticleRender> = {};
  let cacheDirty = false;

  const builtPosts = await mapWithConcurrency(markdownFiles, 8, async (filePath) => {
    const rawMarkdown = await readFile(filePath, "utf8");
    const parsed = matter(rawMarkdown);
    const title = readString(parsed.data.title) || path.basename(filePath, ".md");
    const date = readString(parsed.data.date) || "2026-01-01 00:00:00";
    const slugResult = resolveCanonicalSlug({
      title,
      date,
      rawMarkdown,
      sourceRelativePath: path.relative(myblogRoot, filePath),
      preferredSlug: readString(parsed.data.slug),
      legacyIndex,
    });
    const normalizedBody = normalizeMarkdownBody(rawMarkdown, title);
    const [rewritten, coverImage] = await Promise.all([
      rewriteMarkdownAssetPaths(normalizedBody, {
        sourceFilePath: filePath,
        canonicalSlug: slugResult.canonicalSlug,
        publicDir: targetPublicDir,
        siteBasePath,
        sourceProjectRoot,
        reuseGeneratedAssets,
      }),
      resolveContentAssetValue(readString(parsed.data.cover), {
        sourceFilePath: filePath,
        canonicalSlug: slugResult.canonicalSlug,
        targetPublicDir,
        siteBasePath,
        sourceProjectRoot,
        reuseGeneratedAssets,
      }),
    ]);

    const publishedAt = toIsoDate(date);
    const postType = readString(parsed.data.type).trim() || "Notes";
    const categories = toStringArray(parsed.data.categories);
    const tags = toStringArray(parsed.data.tags);
    const sourceFileRel = path.relative(contentRoot, filePath).split(path.sep).join("/");
    const sourceOffset = rawMarkdown.indexOf(normalizedBody);
    const lineOffset =
      sourceOffset >= 0 ? rawMarkdown.slice(0, sourceOffset).split("\n").length - 1 : 0;

    const cacheKey = options.cacheFilePath
      ? createHash("sha256")
          .update(
            JSON.stringify([
              renderFingerprint,
              sourceFileRel,
              slugResult.canonicalSlug,
              title,
              postType,
              categories,
              tags,
              lineOffset,
              rewritten.markdown,
            ]),
          )
          .digest("hex")
      : "";

    let cached = cacheKey ? rawCache[cacheKey] : undefined;
    if (!cached) {
      const { renderArticleMarkdown } = await loadMarkdownRenderer();
      const rendered = await renderArticleMarkdown(rewritten.markdown, {
        sourceFile: sourceFileRel,
        slug: slugResult.canonicalSlug,
        lineOffset,
      });
      const plainText = toSearchablePlainText(rewritten.markdown);
      cached = {
        html: rendered.html.replace(
          /<img\b([^>]*?)>/g,
          (_m, a: string) =>
            `<img${/\sloading=/.test(a) ? a : `${a} loading="lazy"`}${/\sdecoding=/.test(a) ? "" : ' decoding="async"'}>`,
        ),
        toc: rendered.toc,
        diagnostics: rendered.diagnostics,
        excerpt: createExcerpt(rewritten.markdown, title),
        searchText: createSearchTextFromPlain({
          title,
          type: postType,
          categories,
          tags,
          plainText,
        }),
        readingMinutes: estimateReadingMinutesFromPlain(plainText),
      };
      cacheDirty = true;
    }
    if (cacheKey) nextCache[cacheKey] = cached;

    await assertReferencedArticleAssetsExist({
      articleHtml: cached.html,
      coverImage,
      publicDir: targetPublicDir,
      slug: slugResult.canonicalSlug,
      fileExistsCache,
    });

    const fmAliases = Array.isArray(parsed.data.aliases)
      ? parsed.data.aliases
          .filter((a): a is string => typeof a === "string")
          .map((a) => a.trim().toLowerCase())
          .filter((a) => a !== slugResult.canonicalSlug && validAliasSlugPattern.test(a))
      : [];
    const entry: GeneratedPostArticle = {
      canonicalSlug: slugResult.canonicalSlug,
      aliases: Array.from(new Set([...slugResult.aliases, ...fmAliases])),
      title,
      publishedAt,
      publishedLabel: formatPublishedDate(publishedAt),
      excerpt: cached.excerpt,
      type: postType,
      readingMinutes: cached.readingMinutes,
      coverImage,
      categories,
      tags,
      html: cached.html,
      toc: cached.toc,
    };
    return { entry, searchText: cached.searchText, diagnostics: cached.diagnostics };
  });

  const renderDiagnostics: RenderDiagnostic[] = [];
  const postsBySlug: Record<string, GeneratedPostArticle> = {};
  const postIndex: GeneratedPostIndexEntry[] = [];
  const rawPostSearch = new Map<string, string>();
  for (const { entry, searchText, diagnostics } of builtPosts) {
    renderDiagnostics.push(...diagnostics);
    postsBySlug[entry.canonicalSlug] = entry;
    const { html: _h, toc: _t, ...indexEntry } = entry;
    postIndex.push(indexEntry);
    rawPostSearch.set(entry.canonicalSlug, searchText);
  }

  if (
    options.cacheFilePath &&
    (cacheDirty || Object.keys(rawCache).length !== Object.keys(nextCache).length)
  ) {
    await mkdir(path.dirname(options.cacheFilePath), { recursive: true })
      .then(() => writeFile(options.cacheFilePath!, JSON.stringify(nextCache), "utf8"))
      .catch(() => undefined);
  }

  const canonicalSlugs = new Set(Object.keys(postsBySlug));
  const aliasOwners = new Map<string, string>();
  for (const entry of postIndex) {
    const safeAliases = entry.aliases.filter((alias) => !canonicalSlugs.has(alias));
    for (const alias of safeAliases) {
      const owner = aliasOwners.get(alias);
      if (owner && owner !== entry.canonicalSlug)
        throw new Error(
          `Duplicate post alias "${alias}" declared by "${owner}" and "${entry.canonicalSlug}".`,
        );
      aliasOwners.set(alias, entry.canonicalSlug);
    }
    entry.aliases = postsBySlug[entry.canonicalSlug]!.aliases = safeAliases;
  }
  postIndex.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  const postSearch: Record<string, string> = {};
  for (const entry of postIndex) {
    postSearch[entry.canonicalSlug] = rawPostSearch.get(entry.canonicalSlug) ?? "";
  }

  const [author, friendLinks] = await Promise.all([
    buildAuthorProfile({
      aboutPath,
      configPath,
      posts: postIndex,
      targetPublicDir,
      siteBasePath,
      reuseGeneratedAssets,
    }),
    readFriendLinks(
      linkPath,
      targetPublicDir,
      siteBasePath,
      reuseGeneratedAssets,
      getFriendLinkStatusPath(linkPath),
    ),
  ]);

  return { renderDiagnostics, postIndex, postSearch, postsBySlug, author, friendLinks };
}
