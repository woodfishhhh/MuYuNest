import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import type { PostArticle, PostSummary } from "@/types/content";
import seriesConfig from "@/content/docs-series.json";

vi.mock("@/utils/base-url", () => ({ getBaseUrl: () => "/newBlog/" }));
const summary = {
  canonicalSlug: "first-post", aliases: ["中文别名"], title: "First", publishedAt: "2026-01-01",
  publishedLabel: "Jan 1", excerpt: "Text", type: "Notes", searchText: "search",
  readingMinutes: 1, categories: [], tags: [],
} satisfies PostSummary;
const article: PostArticle = { ...summary, html: "<p>Article</p>", toc: [] };
const fetchMock = vi.fn();
const json = (value: unknown) => new Response(JSON.stringify(value), {
  headers: { "content-type": "application/json" },
});

beforeEach(() => {
  vi.resetModules();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("post content requests", () => {
  it("hides guides from discovery while preserving their article and alias URLs", async () => {
    const hiddenSlug = seriesConfig.find((series) => series.hidden)!.slugs[0];
    const hidden = { ...summary, canonicalSlug: hiddenSlug, aliases: ["hidden-alias"] };
    const hiddenArticle = { ...article, ...hidden };
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/newBlog/post-index.json") return json([summary, hidden]);
      if (url === `/newBlog/articles/${hiddenSlug}.json`) return json(hiddenArticle);
      return new Response("not found", { status: 404 });
    });
    const { getPostSummaries, loadPostArticle } = await import("@/content/posts");
    const [first, second, loaded] = await Promise.all([
      getPostSummaries(),
      getPostSummaries(),
      loadPostArticle("hidden-alias"),
    ]);
    expect(first).toEqual([summary]);
    expect(second).toBe(first);
    expect(loaded).toEqual(hiddenArticle);
  });

  it("loads a direct canonical slug article without waiting for post-index.json", async () => {
    fetchMock.mockResolvedValueOnce(json(article));
    const { loadPostArticle } = await import("@/content/posts");
    await expect(loadPostArticle("first-post")).resolves.toEqual(article);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/newBlog/articles/first-post.json"]);
  });

  it("rejects invalid JSON and retries the index for discovery", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("<html>SPA fallback</html>"))
      .mockResolvedValueOnce(json([summary]));
    const { getPostSummaries } = await import("@/content/posts");
    await expect(getPostSummaries()).rejects.toThrow();
    await expect(getPostSummaries()).resolves.toEqual([summary]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("deduplicates article requests across aliases and canonical URLs", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/newBlog/articles/first-post.json") return json(article);
      if (url === "/newBlog/post-index.json") return json([summary]);
      return new Response("not found", { status: 404 });
    });
    const { loadPostArticle } = await import("@/content/posts");
    const results = await Promise.all([
      loadPostArticle("first-post"),
      loadPostArticle(encodeURIComponent("中文别名")),
    ]);
    expect(results).toEqual([article, article]);
    expect(
      fetchMock.mock.calls.filter(([url]) => url === "/newBlog/articles/first-post.json"),
    ).toHaveLength(1);
  });

  it("rejects a failed index without loading articles and allows an explicit retry", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(json([summary]));
    const { resolvePostSlug } = await import("@/content/posts");
    await expect(resolvePostSlug("first-post")).rejects.toThrow("503");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(resolvePostSlug("first-post")).resolves.toBe("first-post");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns null for unknown slugs after 404 fallback and skips article fetches once index is loaded", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url === "/newBlog/post-index.json") return json([summary]);
      return new Response("not found", { status: 404 });
    });
    const { getPostSummaries, loadPostArticle } = await import("@/content/posts");
    await expect(loadPostArticle("unknown")).resolves.toBeNull();
    await getPostSummaries();
    const callsAfterWarm = fetchMock.mock.calls.length;
    await expect(loadPostArticle("still-unknown")).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(callsAfterWarm);
  });

  it("handles malformed percent-encoded slugs gracefully without throwing URIError", async () => {
    fetchMock.mockResolvedValueOnce(json([summary]));
    const { loadPostArticle, resolvePostSlug } = await import("@/content/posts");
    await expect(resolvePostSlug("foo%ZZ")).resolves.toBeNull();
    await expect(loadPostArticle("foo%ZZ")).resolves.toBeNull();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/newBlog/post-index.json"]);
  });

  it("retries a failed direct article without needing the index", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(json(article));
    const { loadPostArticle } = await import("@/content/posts");
    await expect(loadPostArticle("first-post")).rejects.toThrow("503");
    await expect(loadPostArticle("first-post")).resolves.toEqual(article);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "/newBlog/articles/first-post.json",
      "/newBlog/articles/first-post.json",
    ]);
  });

  it("lazily loads and caches post-search.json with retry on error", async () => {
    const corpus = { "first-post": "full text corpus" };
    fetchMock
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(json(corpus));
    const { getPostSearchIndex } = await import("@/content/posts");
    await expect(getPostSearchIndex()).rejects.toThrow("503");
    await expect(getPostSearchIndex()).resolves.toEqual(corpus);
    await expect(getPostSearchIndex()).resolves.toEqual(corpus);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("gives canonical slugs priority over colliding aliases", async () => {
    fetchMock.mockResolvedValueOnce(
      json([
        { ...summary, aliases: ["second-post"] },
        { ...summary, canonicalSlug: "second-post", aliases: [] },
      ]),
    );
    const { resolvePostSlug } = await import("@/content/posts");
    await expect(resolvePostSlug("second-post")).resolves.toBe("second-post");
  });
});
