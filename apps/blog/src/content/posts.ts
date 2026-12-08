import type { PostArticle, PostSummary } from "@/types/content";
import { getBaseUrl } from "@/utils/base-url";
import { normalizeContentPayload } from "./content-url-normalizer";
import { visiblePostSummaries } from "./post-visibility";

const DIRECT_ARTICLE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const articlePromiseCache = new Map<string, Promise<PostArticle | null>>();
let postIndexPromise: Promise<PostSummary[]> | null = null;
let visibleIndexPromise: Promise<PostSummary[]> | null = null;
let slugIndexPromise: Promise<Map<string, string>> | null = null;
let resolvedSlugIndex: Map<string, string> | null = null;
let postSearchPromise: Promise<Record<string, string>> | null = null;

/**
 * Safely decodes a URL slug without throwing `URIError` on malformed percent
 * sequences such as `/posts/foo%ZZ`.
 */
export function safeDecodeSlug(slug: string): string {
  try {
    return decodeURIComponent(slug).trim();
  } catch {
    return slug.trim();
  }
}

/**
 * Canonical post slugs always consist of lowercase ASCII alphanumeric segments
 * separated by hyphens. Direct fetches are only attempted for slugs matching
 * this invariant so malformed or non-ASCII alias slugs never trigger pointless
 * 404 requests.
 */
export function isDirectArticleSlug(slug: string): boolean {
  return DIRECT_ARTICLE_SLUG_PATTERN.test(slug);
}

async function fetchContent<T>(path: string): Promise<T> {
  const response = await fetch(`${getBaseUrl()}${path}`, { credentials: "same-origin" });
  if (!response.ok) throw new Error(`Failed to load ${path}: ${response.status}`);
  return normalizeContentPayload((await response.json()) as T);
}

function loadPostIndex(): Promise<PostSummary[]> {
  postIndexPromise ??= fetchContent<PostSummary[]>("post-index.json").catch((error) => {
    postIndexPromise = null;
    throw error;
  });
  return postIndexPromise;
}

export function getPostSummaries(): Promise<PostSummary[]> {
  visibleIndexPromise ??= loadPostIndex()
    .then(visiblePostSummaries)
    .catch((error) => {
      visibleIndexPromise = null;
      throw error;
    });
  return visibleIndexPromise;
}

/**
 * Lazily loads and caches the full-text search corpus (`post-search.json`),
 * only invoked when a user enters a query requiring full-text search.
 */
export function getPostSearchIndex(): Promise<Record<string, string>> {
  postSearchPromise ??= fetch(`${getBaseUrl()}post-search.json`, { credentials: "same-origin" })
    .then(async (response) => {
      if (!response.ok) throw new Error(`Failed to load post-search.json: ${response.status}`);
      return (await response.json()) as Record<string, string>;
    })
    .catch((error) => {
      postSearchPromise = null;
      throw error;
    });
  return postSearchPromise;
}

export async function resolvePostSlug(slug: string): Promise<string | null> {
  const decoded = safeDecodeSlug(slug);
  if (!decoded) return null;
  if (resolvedSlugIndex) {
    return resolvedSlugIndex.get(decoded) ?? null;
  }

  slugIndexPromise ??= loadPostIndex()
    .then((posts) => {
      const index = new Map<string, string>();
      for (const post of posts) {
        for (const alias of post.aliases) {
          if (!index.has(alias)) index.set(alias, post.canonicalSlug);
        }
      }
      for (const post of posts) index.set(post.canonicalSlug, post.canonicalSlug);
      resolvedSlugIndex = index;
      return index;
    })
    .catch((error) => {
      slugIndexPromise = null;
      throw error;
    });
  return (await slugIndexPromise).get(decoded) ?? null;
}

async function fetchArticleJson(canonicalSlug: string): Promise<PostArticle | null> {
  const existing = articlePromiseCache.get(canonicalSlug);
  if (existing) return existing;

  const path = `articles/${encodeURIComponent(canonicalSlug)}.json`;
  const request = fetch(`${getBaseUrl()}${path}`, { credentials: "same-origin" })
    .then(async (response) => {
      if (response.status === 404) {
        articlePromiseCache.delete(canonicalSlug);
        return null;
      }
      if (!response.ok) {
        throw new Error(`Failed to load ${path}: ${response.status}`);
      }
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (contentType && !contentType.includes("json")) {
        articlePromiseCache.delete(canonicalSlug);
        return null;
      }
      const payload = (await response.json()) as PostArticle | null;
      if (!payload || typeof payload !== "object" || typeof payload.canonicalSlug !== "string") {
        articlePromiseCache.delete(canonicalSlug);
        return null;
      }
      return normalizeContentPayload(payload);
    })
    .catch((error) => {
      articlePromiseCache.delete(canonicalSlug);
      throw error;
    });

  articlePromiseCache.set(canonicalSlug, request);
  return request;
}

export async function loadPostArticle(slug: string): Promise<PostArticle | null> {
  const decoded = safeDecodeSlug(slug);
  if (!decoded) return null;

  // Fast path: if the slug index is already resident in memory, resolve synchronously
  // without issuing a speculative request for unknown or aliased slugs.
  if (resolvedSlugIndex) {
    const canonicalSlug = resolvedSlugIndex.get(decoded) ?? null;
    if (!canonicalSlug) return null;
    return fetchArticleJson(canonicalSlug);
  }

  // Direct canonical-slug fast path: request `/articles/<slug>.json` immediately
  // without waiting for `post-index.json`, eliminating the serial waterfall on
  // direct post entry. Only fall back to the index if the direct fetch misses.
  if (isDirectArticleSlug(decoded)) {
    const direct = await fetchArticleJson(decoded);
    if (direct) {
      if (direct.canonicalSlug !== decoded) {
        articlePromiseCache.set(direct.canonicalSlug, Promise.resolve(direct));
      }
      return direct;
    }
    const canonicalSlug = await resolvePostSlug(decoded);
    if (!canonicalSlug || canonicalSlug === decoded) return null;
    return fetchArticleJson(canonicalSlug);
  }

  const canonicalSlug = await resolvePostSlug(decoded);
  if (!canonicalSlug) return null;
  return fetchArticleJson(canonicalSlug);
}
