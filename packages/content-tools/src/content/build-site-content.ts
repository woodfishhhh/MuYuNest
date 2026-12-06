import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

import MarkdownIt from "markdown-it";
import matter from "gray-matter";
import yaml from "js-yaml";
import type { RenderDiagnostic } from "./markdown-renderer.js";

let renderModulePromise: Promise<typeof import("./markdown-renderer.js")> | null = null;
function loadMarkdownRenderer() {
  return (renderModulePromise ??= import("./markdown-renderer.js"));
}


import {
  buildLegacySlugIndex,
  normalizeMarkdownBody,
  resolveAssetReference,
  resolveCanonicalSlug,
  toSitePublicUrl,
  rewriteMarkdownAssetPaths,
} from "./generator-core.js";
import {
  getFriendLinkStatusPath,
  normalizeFriendLinkUrl,
  readFriendLinkStatus,
} from "./friend-link-status.js";

export interface GeneratedPostIndexEntry {
  canonicalSlug: string;
  aliases: string[];
  title: string;
  publishedAt: string;
  publishedLabel: string;
  excerpt: string;
  type: string;
  searchText: string;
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
  poem: {
    title: string;
    author: string;
    lines: string[];
  };
  oneself: {
    location: string;
    birthDate: string;
    university: string;
    major: string;
  };
  tenyear: {
    tips: string;
    title: string;
    text: string;
    start: string;
    end: string;
  };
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

const RENDER_CACHE_VERSION = "v1-singleton-renderer";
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


export async function buildSiteContent(
  options: BuildSiteContentOptions,
): Promise<SiteContentBuildResult> {
  const sourceProjectRoot = options.sourceProjectRoot;
  const contentRoot = options.contentRoot ?? path.join(sourceProjectRoot, "content");
  const myblogRoot = path.join(contentRoot, "source", "myblog");
  const legacyPostsRoot = path.join(contentRoot, "posts");
  const aboutPath = path.join(
    contentRoot,
    "source",
    "blog",
    "source",
    "_data",
    "about.yml",
  );
  const linkPath = path.join(
    contentRoot,
    "source",
    "blog",
    "source",
    "_data",
    "link.yml",
  );
  const statusPath = getFriendLinkStatusPath(linkPath);
  const configPath = path.join(contentRoot, "source", "blog", "_config.yml");
  const targetPublicDir = options.targetPublicDir ?? path.join(sourceProjectRoot, "public");
  const siteBasePath = options.siteBasePath;
  const reuseGeneratedAssets = options.reuseGeneratedAssets ?? false;
  const renderDiagnostics: RenderDiagnostic[] = [];

  const [legacyEntries, markdownFiles, rawCache] = await Promise.all([
    readLegacyEntries(legacyPostsRoot),
    collectMarkdownFiles(myblogRoot),
    options.cacheFilePath ? readRenderCache(options.cacheFilePath) : Promise.resolve<Record<string, CachedArticleRender>>({}),
  ]);
  const legacyIndex = buildLegacySlugIndex(legacyEntries);
  const postsBySlug: Record<string, GeneratedPostArticle> = {};
  const postIndex: GeneratedPostIndexEntry[] = [];
  const fileExistsCache = new Map<string, boolean>();
  const nextCache: Record<string, CachedArticleRender> = {};
  let cacheDirty = false;

  const builtPosts = await mapWithConcurrency(markdownFiles, 8, async (filePath) => {
    const rawMarkdown = await readFile(filePath, "utf8");
    const parsed = matter(rawMarkdown);
    const title = readString(parsed.data.title) || path.basename(filePath, ".md");
    const date = readString(parsed.data.date) || "2026-01-01 00:00:00";
    const sourceRelativePath = path.relative(myblogRoot, filePath);
    const slugResult = resolveCanonicalSlug({
      title,
      date,
      rawMarkdown,
      sourceRelativePath,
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
    const postType = resolvePostType(parsed.data.type);
    const categories = toStringArray(parsed.data.categories);
    const tags = toStringArray(parsed.data.tags);
    const sourceFileRel = path.relative(contentRoot, filePath).split(path.sep).join("/");
    const sourceOffset = rawMarkdown.indexOf(normalizedBody);
    const lineOffset = sourceOffset >= 0 ? rawMarkdown.slice(0, sourceOffset).split("\n").length - 1 : 0;

    const cacheKey = options.cacheFilePath
      ? createHash("sha256")
          .update(
            JSON.stringify([
              RENDER_CACHE_VERSION,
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
      const renderedArticle = await renderArticleMarkdown(rewritten.markdown, {
        sourceFile: sourceFileRel,
        slug: slugResult.canonicalSlug,
        lineOffset,
      });
      const plainText = toSearchablePlainText(rewritten.markdown);
      cached = {
        html: addLazyImageAttributes(renderedArticle.html),
        toc: renderedArticle.toc,
        diagnostics: renderedArticle.diagnostics,
        excerpt: createExcerpt(rewritten.markdown, title),
        searchText: createSearchTextFromPlain({ title, type: postType, categories, tags, plainText }),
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

    const frontmatterAliases = normalizeFrontmatterAliases(
      parsed.data.aliases,
      slugResult.canonicalSlug,
    );
    const aliases = Array.from(new Set([...slugResult.aliases, ...frontmatterAliases]));
    const entry: GeneratedPostArticle = {
      canonicalSlug: slugResult.canonicalSlug,
      aliases,
      title,
      publishedAt,
      publishedLabel: formatPublishedDate(publishedAt),
      excerpt: cached.excerpt,
      type: postType,
      searchText: cached.searchText,
      readingMinutes: cached.readingMinutes,
      coverImage,
      categories,
      tags,
      html: cached.html,
      toc: cached.toc,
    };
    return { entry, diagnostics: cached.diagnostics };
  });

  for (const { entry, diagnostics } of builtPosts) {
    renderDiagnostics.push(...diagnostics);
    postsBySlug[entry.canonicalSlug] = entry;
    postIndex.push({
      canonicalSlug: entry.canonicalSlug,
      aliases: entry.aliases,
      title: entry.title,
      publishedAt: entry.publishedAt,
      publishedLabel: entry.publishedLabel,
      excerpt: entry.excerpt,
      type: entry.type,
      searchText: entry.searchText,
      readingMinutes: entry.readingMinutes,
      coverImage: entry.coverImage,
      categories: entry.categories,
      tags: entry.tags,
    });
  }

  if (options.cacheFilePath && (cacheDirty || Object.keys(rawCache).length !== Object.keys(nextCache).length)) {
    await writeRenderCache(options.cacheFilePath, nextCache);
  }

  const canonicalSlugs = new Set(Object.keys(postsBySlug));
  const aliasOwners = new Map<string, string>();
  for (const entry of postIndex) {
    const safeAliases = entry.aliases.filter((alias) => !canonicalSlugs.has(alias));
    for (const alias of safeAliases) {
      const existingOwner = aliasOwners.get(alias);
      if (existingOwner && existingOwner !== entry.canonicalSlug) {
        throw new Error(
          `Duplicate post alias "${alias}" declared by "${existingOwner}" and "${entry.canonicalSlug}".`,
        );
      }
      aliasOwners.set(alias, entry.canonicalSlug);
    }
    entry.aliases = safeAliases;
    postsBySlug[entry.canonicalSlug].aliases = safeAliases;
  }

  postIndex.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));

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
      statusPath,
    ),
  ]);

  return {
    renderDiagnostics,
    postIndex,
    postsBySlug,
    author,
    friendLinks,
  };
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
}

async function readRenderCache(cacheFilePath: string): Promise<Record<string, CachedArticleRender>> {
  try {
    const raw = await readFile(cacheFilePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CachedArticleRender>) : {};
  } catch {
    return {};
  }
}

async function writeRenderCache(cacheFilePath: string, data: Record<string, CachedArticleRender>) {
  try {
    await mkdir(path.dirname(cacheFilePath), { recursive: true });
    await writeFile(cacheFilePath, JSON.stringify(data), "utf8");
  } catch {
    // Cache persistence is best-effort; never fail a content build on cache write errors.
  }
}

async function readLegacyEntries(legacyPostsRoot: string) {
  try {
    const directories = (await readdir(legacyPostsRoot, { withFileTypes: true })).filter((d) =>
      d.isDirectory(),
    );
    return await Promise.all(
      directories.map(async (directory) => {
        const filePath = path.join(legacyPostsRoot, directory.name, "index.md");
        const rawMarkdown = await readFile(filePath, "utf8");
        const parsed = matter(rawMarkdown);
        return {
          slug: directory.name,
          title: readString(parsed.data.title) || directory.name,
          date: readString(parsed.data.date) || "2026-01-01 00:00:00",
          rawMarkdown,
        };
      }),
    );
  } catch {
    return [];
  }
}

async function collectMarkdownFiles(root: string): Promise<string[]> {
  const files: string[] = [];

  async function walk(currentPath: string) {
    const entries = await readdir(currentPath, { withFileTypes: true });

    for (const entry of entries) {
      const resolvedPath = path.join(currentPath, entry.name);

      if (entry.isDirectory()) {
        await walk(resolvedPath);
        continue;
      }

      if (entry.isFile() && resolvedPath.endsWith(".md")) {
        files.push(resolvedPath);
      }
    }
  }

  try {
    await walk(root);
  } catch {
    return [];
  }

  return files;
}

function stripHtml(value: string) {
  return value.replace(/<[^>]+>/g, "");
}

function stripInlineMarkdown(value: string) {
  return stripHtml(value)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_]{1,2}(.*?)[*_]{1,2}/g, "$1")
    .replace(/`([^`]+)`/g, "$1");
}

export function stripFencedCodeBlocks(markdown: string) {
  const output: string[] = [];
  let activeFence: { marker: "`" | "~"; length: number } | null = null;

  for (const line of markdown.split(/\r?\n/)) {
    if (!activeFence) {
      const openingFence = line.match(/^[ \t]*(`{3,}|~{3,})/);

      if (!openingFence) {
        output.push(line);
        continue;
      }

      activeFence = {
        marker: openingFence[1][0] as "`" | "~",
        length: openingFence[1].length,
      };
      output.push("");
      continue;
    }

    const closingFence = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
    if (
      closingFence &&
      closingFence[1][0] === activeFence.marker &&
      closingFence[1].length >= activeFence.length
    ) {
      activeFence = null;
      output.push("");
    }
  }

  return output.join("\n");
}

export function createExcerpt(markdown: string, title: string) {
  const tokens = excerptMd.parse(markdown, {});
  let plainText: string | undefined;
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index].type !== "paragraph_open" || tokens[index + 1]?.type !== "inline") continue;
    const candidate = toExcerptPlainText(tokens[index + 1].content);
    if (candidate && !/^\[toc\]$/i.test(candidate)) {
      plainText = candidate;
      break;
    }
  }
  const finalText = plainText ?? `A deep dive into ${title}.`;
  return `${finalText.slice(0, 150)}${finalText.length > 150 ? "..." : ""}`;
}

function toExcerptPlainText(block: string) {
  return stripInlineMarkdown(
    block.replace(/!\[[^\]]*\]\([^)]+\)/g, " ").replace(/<img\b[^>]*>/gi, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

function resolvePostType(value: unknown) {
  return readString(value).trim() || "Notes";
}

function createSearchTextFromPlain(options: {
  title: string;
  type: string;
  categories: string[];
  tags: string[];
  plainText: string;
}) {
  return [
    options.title,
    options.type,
    options.categories.join(" "),
    options.tags.join(" "),
    options.plainText,
  ]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function createSearchText(options: {
  title: string;
  type: string;
  categories: string[];
  tags: string[];
  markdown: string;
}) {
  return createSearchTextFromPlain({
    ...options,
    plainText: toSearchablePlainText(options.markdown),
  });
}

function estimateReadingMinutesFromPlain(plainText: string) {
  if (!plainText) return 1;
  const cjkCount = (plainText.match(cjkCharPattern) ?? []).length;
  const wordCount = plainText.replace(cjkCharPattern, " ").split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil((cjkCount + wordCount) / 220));
}

export function estimateReadingMinutes(markdown: string) {
  return estimateReadingMinutesFromPlain(toSearchablePlainText(markdown));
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
  if (!rawValue) {
    return options.canonicalSlug ? null : "";
  }

  const resolved = await resolveAssetReference(rawValue, {
    sourceFilePath: options.sourceFilePath,
    publicDir: options.targetPublicDir,
    siteBasePath: options.siteBasePath,
    canonicalSlug: options.canonicalSlug,
    sourceProjectRoot: options.sourceProjectRoot,
    reuseGeneratedAssets: options.reuseGeneratedAssets,
  });

  if (resolved) {
    return resolved;
  }

  const normalized = toSitePublicUrl(rawValue, options.siteBasePath);
  if (normalized !== rawValue) {
    return normalized;
  }

  return options.canonicalSlug ? null : rawValue;
}

async function resolveContentAssetText(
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
  return (await resolveContentAssetValue(rawValue, options)) ?? "";
}

async function buildAuthorProfile(options: {
  aboutPath: string;
  configPath: string;
  posts: GeneratedPostIndexEntry[];
  targetPublicDir: string;
  siteBasePath?: string;
  reuseGeneratedAssets?: boolean;
}): Promise<GeneratedAuthorProfile> {
  const tagsSet = new Set<string>();
  const categoriesSet = new Set<string>();
  for (const post of options.posts) {
    for (const tag of post.tags) tagsSet.add(tag);
    for (const category of post.categories) categoriesSet.add(category);
  }

  const configText = await safeReadFile(options.configPath);
  const configData =
    (yaml.load(configText) as { author?: unknown; subtitle?: unknown } | undefined) ?? {};
  const aboutText = await safeReadFile(options.aboutPath);
  const aboutData = (yaml.load(aboutText) as Record<string, any> | undefined) ?? {};
  const rawHeroImage = readString(aboutData.hero?.image) || readString(aboutData.authorinfo?.image);
  const heroImage = await resolveContentAssetText(rawHeroImage, {
    sourceFilePath: options.aboutPath,
    targetPublicDir: options.targetPublicDir,
    siteBasePath: options.siteBasePath,
    reuseGeneratedAssets: options.reuseGeneratedAssets,
  });

  const poemRaw = aboutData.poem || {};
  const poem = {
    title: readString(poemRaw.title),
    author: readString(poemRaw.author) || readString(aboutData.contentinfo?.name),
    lines: toStringArray(poemRaw.lines),
  };

  const oneselfRaw = aboutData.oneself || {};
  const oneself = {
    location: readString(oneselfRaw.location),
    birthDate: readString(oneselfRaw.birthDate) || readString(oneselfRaw.birthYear),
    university: readString(oneselfRaw.university),
    major: readString(oneselfRaw.major),
  };

  const tenyearRaw = aboutData.tenyear || {};
  const tenyear = {
    tips: readString(tenyearRaw.tips),
    title: readString(tenyearRaw.title),
    text: readString(tenyearRaw.text),
    start: readString(tenyearRaw.start),
    end: readString(tenyearRaw.end),
  };

  const contactsRaw = aboutData.contacts || {};
  const contacts = {
    github: readString(contactsRaw.github),
    bilibili: readString(contactsRaw.bilibili),
    qq: readString(contactsRaw.qq),
    wechat: readString(contactsRaw.wechat),
    email: readString(contactsRaw.email),
    douyin: readString(contactsRaw.douyin),
  };

  return {
    name: readString(aboutData.contentinfo?.name) || readString(configData.author) || "Woodfish",
    title: readString(aboutData.contentinfo?.title) || "Developer",
    heroImage,
    postsCount: options.posts.length,
    tagsCount: tagsSet.size,
    categoriesCount: categoriesSet.size,
    skills: await normalizeSkills(
      aboutData.skills?.tags,
      options.aboutPath,
      options.targetPublicDir,
      options.siteBasePath,
      options.reuseGeneratedAssets,
    ),
    poem,
    oneself,
    tenyear,
    contacts,
  };
}

async function readFriendLinks(
  linkPath: string,
  targetPublicDir: string,
  siteBasePath?: string,
  reuseGeneratedAssets?: boolean,
  statusPath = getFriendLinkStatusPath(linkPath),
): Promise<GeneratedFriendLink[]> {
  const raw = await safeReadFile(linkPath);
  const data = (yaml.load(raw) as { links?: unknown } | undefined) ?? {};
  const offlineLinks = await readFriendLinkStatus(statusPath);
  const result: GeneratedFriendLink[] = [];
  const groups = Array.isArray(data.links) ? data.links : [];

  for (const group of groups) {
    const typedGroup =
      typeof group === "object" && group !== null
        ? (group as { class_name?: unknown; link_list?: unknown })
        : null;
    const className = readString(typedGroup?.class_name);
    const linkList = Array.isArray(typedGroup?.link_list) ? typedGroup.link_list : [];

    for (const item of linkList) {
      const typedItem =
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
      const name = readString(typedItem?.name);
      const link = readString(typedItem?.link);
      if (!name || !link) {
        continue;
      }

      const rawAvatar = readString(typedItem?.avatar);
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
        descr: readString(typedItem?.descr) || undefined,
        className: className || undefined,
        ...(offlineLinks.has(normalizeFriendLinkUrl(link)) ? { offline: true } : {}),
      });
    }
  }

  return result;
}

async function safeReadFile(filePath: string) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

async function normalizeSkills(
  value: unknown,
  sourceFilePath: string,
  targetPublicDir: string,
  siteBasePath?: string,
  reuseGeneratedAssets?: boolean,
) {
  if (!Array.isArray(value)) {
    return [];
  }

  const normalized = await Promise.all(
    value.map(async (item) => {
      const typedItem =
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : null;
      const title = readString(typedItem?.title);
      if (!title) {
        return null;
      }

      const rawImage = readString(typedItem?.img);
      const image = rawImage
        ? await resolveContentAssetText(rawImage, {
            sourceFilePath,
            targetPublicDir,
            siteBasePath,
            reuseGeneratedAssets,
          })
        : "";

      return {
        title,
        color: readString(typedItem?.color),
        img: image,
        officialUrl: readString(typedItem?.officialUrl),
      };
    }),
  );

  return normalized.filter(
    (item): item is { title: string; color: string; img: string; officialUrl: string } =>
      item !== null,
  );
}

export function readString(value: unknown) {
  if (typeof value === "string") {
    return value.trim();
  }

  if (typeof value === "number") {
    return String(value);
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  return "";
}

export function toStringArray(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map(readString).filter(Boolean);
}

function normalizeFrontmatterAliases(value: unknown, canonicalSlug: string) {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .filter((item): item is string => typeof item === "string")
        .map((alias) => alias.trim().toLowerCase())
        .filter((alias) => alias !== canonicalSlug && validAliasSlugPattern.test(alias)),
    ),
  );
}

function toIsoDate(value: string) {
  const parsedTimestamp = value.match(timestampPattern);

  if (parsedTimestamp) {
    const [, year, month, day, hour = "0", minute = "0", second = "0"] = parsedTimestamp;
    return new Date(
      Date.UTC(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second),
      ),
    ).toISOString();
  }

  const parsedDate = new Date(value);
  return Number.isNaN(parsedDate.getTime())
    ? new Date("2026-01-01T00:00:00.000Z").toISOString()
    : parsedDate.toISOString();
}

function formatPublishedDate(value: string) {
  const parsedTimestamp = value.match(timestampPattern);

  if (parsedTimestamp) {
    const [, year, month, day, hour = "0", minute = "0", second = "0"] = parsedTimestamp;
    const date = new Date(
      Date.UTC(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second),
      ),
    );

    return dateFormatter.format(date);
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

function addLazyImageAttributes(html: string) {
  return html.replace(/<img\b([^>]*?)>/g, (_match, attributes) => {
    let nextAttributes = attributes;

    if (!/\sloading=/.test(nextAttributes)) {
      nextAttributes += ' loading="lazy"';
    }

    if (!/\sdecoding=/.test(nextAttributes)) {
      nextAttributes += ' decoding="async"';
    }

    return `<img${nextAttributes}>`;
  });
}

async function assertReferencedArticleAssetsExist(options: {
  articleHtml: string;
  coverImage: string | null;
  publicDir: string;
  slug: string;
  fileExistsCache?: Map<string, boolean>;
}) {
  const references = [
    ...Array.from(options.articleHtml.matchAll(/<img\b[^>]*?\bsrc=(["'])([^"']+)\1/gi)).map(
      (match) => match[2] ?? "",
    ),
    options.coverImage ?? "",
  ].filter((reference) => isGeneratedLocalAssetReference(reference));
  const missingAssets: string[] = [];

  for (const reference of references) {
    const expectedPath = generatedAssetPath(reference, options.publicDir);
    let exists = options.fileExistsCache?.get(expectedPath);
    if (exists === undefined) {
      exists = await fileExists(expectedPath);
      options.fileExistsCache?.set(expectedPath, exists);
    }
    if (!exists) {
      missingAssets.push(`${reference} -> ${expectedPath}`);
    }
  }

  if (missingAssets.length > 0) {
    throw new Error(
      `Post "${options.slug}" references missing generated image(s): ${missingAssets.join(", ")}`,
    );
  }
}

function isGeneratedLocalAssetReference(reference: string) {
  const withoutBase = stripSiteBasePath(reference);
  return (
    withoutBase.startsWith("/remote-assets/") ||
    withoutBase.startsWith("/content-assets/") ||
    withoutBase.startsWith("/imported-assets/")
  );
}

function generatedAssetPath(reference: string, publicDir: string) {
  return path.join(publicDir, ...stripSiteBasePath(reference).replace(/^\/+/, "").split("/"));
}

function stripSiteBasePath(reference: string) {
  try {
    const parsed = new URL(reference, "https://local.invalid");
    const match = parsed.pathname.match(/\/(?:remote-assets|content-assets|imported-assets)\/.+$/);
    return match?.[0] ?? parsed.pathname;
  } catch {
    const match = reference.match(/\/(?:remote-assets|content-assets|imported-assets)\/.+$/);
    return match?.[0] ?? reference;
  }
}

async function fileExists(filePath: string) {
  try {
    const fileStat = await stat(filePath);
    return fileStat.isFile();
  } catch {
    return false;
  }
}
