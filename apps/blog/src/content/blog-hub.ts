import type { PostSummary } from "@/types/content";

export type BlogSortKey = "latest" | "oldest" | "reading-time" | "alphabetical";

export interface BlogFacet {
  value: string;
  count: number;
}

export interface BlogFacets {
  types: BlogFacet[];
  categories: BlogFacet[];
  tags: BlogFacet[];
}

export interface BlogFilters {
  query?: string;
  type?: string;
  category?: string;
  tag?: string;
}

export type PostSearchCorpus = Readonly<Record<string, string>>;

interface FacetBuckets {
  facets: BlogFacets;
  byType: Map<string, PostSummary[]>;
  byCategory: Map<string, PostSummary[]>;
  byTag: Map<string, PostSummary[]>;
}

interface CollectionIndex {
  length: number;
  facetBuckets?: FacetBuckets;
  sorted: Partial<Record<BlogSortKey, PostSummary[]>>;
  queryCache: Map<string, PostSummary[]>;
  corpusQueryCaches: WeakMap<PostSearchCorpus, Map<string, PostSummary[]>>;
}

const summaryDocs = new WeakMap<PostSummary, string>();
const inlineFullDocs = new WeakMap<PostSummary, string>();
const corpusFullDocs = new WeakMap<PostSearchCorpus, WeakMap<PostSummary, string>>();
const publishedTimes = new WeakMap<PostSummary, number>();
const collectionIndices = new WeakMap<PostSummary[], CollectionIndex>();
const titleCollator = new Intl.Collator("zh-Hans-CN");

function getSummaryDoc(post: PostSummary): string {
  let summary = summaryDocs.get(post);
  if (summary === undefined) {
    summary = normalizeQuery(
      [post.title, post.excerpt, post.type, ...post.categories, ...post.tags].join(" "),
    );
    summaryDocs.set(post, summary);
  }
  return summary;
}

function getFullSearchDoc(post: PostSummary, searchCorpus?: PostSearchCorpus | null): string {
  if (post.searchText !== undefined) {
    let full = inlineFullDocs.get(post);
    if (full === undefined) {
      full = `${getSummaryDoc(post)} ${normalizeQuery(post.searchText)}`;
      inlineFullDocs.set(post, full);
    }
    return full;
  }
  if (!searchCorpus) {
    return getSummaryDoc(post);
  }
  let postMap = corpusFullDocs.get(searchCorpus);
  if (!postMap) {
    postMap = new WeakMap<PostSummary, string>();
    corpusFullDocs.set(searchCorpus, postMap);
  }
  let full = postMap.get(post);
  if (full === undefined) {
    full = `${getSummaryDoc(post)} ${normalizeQuery(searchCorpus[post.canonicalSlug])}`;
    postMap.set(post, full);
  }
  return full;
}

export function needsFullTextSearch(query: string | undefined): boolean {
  const normalized = normalizeQuery(query);
  if (!normalized) return false;
  return normalized.length >= 8 || normalized.includes(" ");
}

function publishedTime(post: PostSummary): number {
  let time = publishedTimes.get(post);
  if (time === undefined) {
    time = Date.parse(post.publishedAt);
    publishedTimes.set(post, time);
  }
  return time;
}

function addToBucket(map: Map<string, PostSummary[]>, rawKey: string, post: PostSummary) {
  const key = rawKey.trim();
  if (!key) return;
  let bucket = map.get(key);
  if (!bucket) {
    bucket = [];
    map.set(key, bucket);
  }
  bucket.push(post);
}

function bucketsToFacets(map: Map<string, PostSummary[]>): BlogFacet[] {
  const facets: BlogFacet[] = [];
  for (const [value, list] of map) {
    facets.push({ value, count: list.length });
  }
  return facets.sort((a, b) => b.count - a.count);
}

function getCollectionIndex(posts: PostSummary[]): CollectionIndex {
  let index = collectionIndices.get(posts);
  if (!index || index.length !== posts.length) {
    index = {
      length: posts.length,
      sorted: {},
      queryCache: new Map(),
      corpusQueryCaches: new WeakMap(),
    };
    collectionIndices.set(posts, index);
  }
  return index;
}

function getFacetBuckets(posts: PostSummary[], index: CollectionIndex): FacetBuckets {
  if (!index.facetBuckets) {
    const byType = new Map<string, PostSummary[]>();
    const byCategory = new Map<string, PostSummary[]>();
    const byTag = new Map<string, PostSummary[]>();

    for (const post of posts) {
      addToBucket(byType, post.type, post);
      for (const cat of post.categories) addToBucket(byCategory, cat, post);
      for (const tag of post.tags) addToBucket(byTag, tag, post);
    }

    index.facetBuckets = {
      facets: {
        types: bucketsToFacets(byType),
        categories: bucketsToFacets(byCategory),
        tags: bucketsToFacets(byTag),
      },
      byType,
      byCategory,
      byTag,
    };
  }
  return index.facetBuckets;
}

export function filterBlogPosts(
  posts: PostSummary[],
  filters: BlogFilters = {},
  searchCorpus?: PostSearchCorpus | null,
) {
  const query = normalizeQuery(filters.query);
  const selectedType = filters.type?.trim() ?? "";
  const selectedCategory = filters.category?.trim() ?? "";
  const selectedTag = filters.tag?.trim() ?? "";

  if (!query && !selectedType && !selectedCategory && !selectedTag) {
    return [...posts];
  }

  const index = getCollectionIndex(posts);
  const terms = query ? query.split(" ") : [];
  const useFullText = query.length >= 8 || terms.length >= 2;
  const activeQueryCache = (() => {
    if (!useFullText || !searchCorpus) return index.queryCache;
    let corpusCache = index.corpusQueryCaches.get(searchCorpus);
    if (!corpusCache) {
      corpusCache = new Map();
      index.corpusQueryCaches.set(searchCorpus, corpusCache);
    }
    return corpusCache;
  })();

  const cacheKey = `${selectedType}\0${selectedCategory}\0${selectedTag}\0${query}`;
  const cachedResult = activeQueryCache.get(cacheKey);
  if (cachedResult) {
    return [...cachedResult];
  }

  // Only build facet maps when a facet filter is actually active.
  let candidates: PostSummary[] = posts;
  if (selectedType || selectedCategory || selectedTag) {
    const buckets = getFacetBuckets(posts, index);
    if (selectedType) {
      const bucket = buckets.byType.get(selectedType);
      if (!bucket) return [];
      if (bucket.length < candidates.length) candidates = bucket;
    }
    if (selectedCategory) {
      const bucket = buckets.byCategory.get(selectedCategory);
      if (!bucket) return [];
      if (bucket.length < candidates.length) candidates = bucket;
    }
    if (selectedTag) {
      const bucket = buckets.byTag.get(selectedTag);
      if (!bucket) return [];
      if (bucket.length < candidates.length) candidates = bucket;
    }
  }

  const result = candidates.filter((post) => {
    if (selectedType && post.type !== selectedType) return false;
    if (selectedCategory && !post.categories.includes(selectedCategory)) return false;
    if (selectedTag && !post.tags.includes(selectedTag)) return false;
    if (!query) return true;
    const haystack = useFullText ? getFullSearchDoc(post, searchCorpus) : getSummaryDoc(post);
    for (let i = 0; i < terms.length; i++) {
      if (!haystack.includes(terms[i])) return false;
    }
    return true;
  });

  if (activeQueryCache.size >= 64) {
    activeQueryCache.clear();
  }
  activeQueryCache.set(cacheKey, result);
  return [...result];
}

export function sortBlogPosts(posts: PostSummary[], sortKey: BlogSortKey = "latest") {
  const index = getCollectionIndex(posts);
  let cached = index.sorted[sortKey];
  if (!cached) {
    cached = [...posts].sort((left, right) => {
      if (sortKey === "oldest") return publishedTime(left) - publishedTime(right);
      if (sortKey === "reading-time") {
        return (
          right.readingMinutes - left.readingMinutes || publishedTime(right) - publishedTime(left)
        );
      }
      if (sortKey === "alphabetical") return titleCollator.compare(left.title, right.title);
      return publishedTime(right) - publishedTime(left);
    });
    index.sorted[sortKey] = cached;
  }
  return [...cached];
}

export function buildBlogFacets(posts: PostSummary[]): BlogFacets {
  return getFacetBuckets(posts, getCollectionIndex(posts)).facets;
}

function normalizeQuery(value: string | undefined) {
  return (value ?? "").toLowerCase().replace(/\s+/g, " ").trim();
}
