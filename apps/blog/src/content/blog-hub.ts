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

interface SearchDoc {
  summary: string;
  full: string;
}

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
}

const searchDocuments = new WeakMap<PostSummary, SearchDoc>();
const publishedTimes = new WeakMap<PostSummary, number>();
const collectionIndices = new WeakMap<PostSummary[], CollectionIndex>();
const titleCollator = new Intl.Collator("zh-Hans-CN");

function searchDocument(post: PostSummary): SearchDoc {
  let doc = searchDocuments.get(post);
  if (!doc) {
    const summary = normalizeQuery(
      [post.title, post.excerpt, post.type, ...post.categories, ...post.tags].join(" "),
    );
    doc = { summary, full: `${summary} ${normalizeQuery(post.searchText)}` };
    searchDocuments.set(post, doc);
  }
  return doc;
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

export function filterBlogPosts(posts: PostSummary[], filters: BlogFilters = {}) {
  const query = normalizeQuery(filters.query);
  const selectedType = filters.type?.trim() ?? "";
  const selectedCategory = filters.category?.trim() ?? "";
  const selectedTag = filters.tag?.trim() ?? "";

  if (!query && !selectedType && !selectedCategory && !selectedTag) {
    return [...posts];
  }

  const index = getCollectionIndex(posts);
  const cacheKey = `${selectedType}\0${selectedCategory}\0${selectedTag}\0${query}`;
  const cachedResult = index.queryCache.get(cacheKey);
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

  const terms = query ? query.split(" ") : [];
  const useFullText = query.length >= 8 || terms.length >= 2;

  const result = candidates.filter((post) => {
    if (selectedType && post.type !== selectedType) return false;
    if (selectedCategory && !post.categories.includes(selectedCategory)) return false;
    if (selectedTag && !post.tags.includes(selectedTag)) return false;
    if (!query) return true;
    const doc = searchDocument(post);
    const haystack = useFullText ? doc.full : doc.summary;
    for (let i = 0; i < terms.length; i++) {
      if (!haystack.includes(terms[i])) return false;
    }
    return true;
  });

  if (index.queryCache.size >= 64) {
    index.queryCache.clear();
  }
  index.queryCache.set(cacheKey, result);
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
          right.readingMinutes - left.readingMinutes ||
          publishedTime(right) - publishedTime(left)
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
