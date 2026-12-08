import type { AuthorProfileData, FriendLinkData, PostArticle, PostSummary, WorkProjectData } from "@/types/content";
import { getPostSearchIndex, getPostSummaries, loadPostArticle, resolvePostSlug } from "@blog/content/posts";
import { loadAuthorProfile } from "@blog/content/author";
import { loadFriendLinks } from "@blog/content/friends";
import { getWorkProjects } from "@blog/content/works";
import { filterBlogPosts, needsFullTextSearch } from "@blog/content/blog-hub";
import series from "@blog/content/docs-series.json";

export type Series = (typeof series)[number];
export type SearchHit = PostSummary;

export interface ContentSource {
  listPosts(): Promise<PostSummary[]>;
  resolveSlug(slug: string): Promise<string | null>;
  getPost(slug: string): Promise<{ article: PostArticle; canonicalSlug: string } | null>;
  search(query: string): Promise<SearchHit[]>;
  getProfile(): Promise<AuthorProfileData>;
  listFriends(): Promise<FriendLinkData[]>;
  listWorks(): Promise<WorkProjectData[]>;
  listSeries(): Promise<Series[]>;
}

const mode = import.meta.env.VITE_CONTENT_SOURCE || "static";
if (mode !== "static") throw new Error(`Content source is not available yet: ${mode}`);

export const contentSource: ContentSource = {
  listPosts: getPostSummaries,
  resolveSlug: resolvePostSlug,
  async getPost(slug) {
    const article = await loadPostArticle(slug);
    return article ? { article, canonicalSlug: article.canonicalSlug } : null;
  },
  async search(query) {
    const [posts, corpus] = await Promise.all([
      getPostSummaries(),
      needsFullTextSearch(query) ? getPostSearchIndex().catch(() => null) : Promise.resolve(null),
    ]);
    return filterBlogPosts(posts, { query }, corpus);
  },
  getProfile: loadAuthorProfile,
  listFriends: loadFriendLinks,
  async listWorks() { return getWorkProjects(); },
  async listSeries() { return series; },
};
