import { computed } from "vue";
import {
  useRoute,
  useRouter,
  type LocationQuery,
  type LocationQueryRaw,
  type LocationQueryValue,
} from "vue-router";

import type { BlogFilters, BlogSortKey } from "@/content/blog-hub";
import { sanitizeFilterValue, sanitizeSearchQuery } from "@/utils/input-validator";

type BlogQueryKey = "q" | "type" | "category" | "tag" | "sort";
const DEFAULT_SORT: BlogSortKey = "latest";
const SORT_KEYS = new Set<string>(["latest", "oldest", "reading-time", "alphabetical"]);

const readQueryValue = (value: LocationQueryValue | LocationQueryValue[] | undefined) =>
  (Array.isArray(value) ? value[0] : value)?.trim() ?? "";

function buildNextQuery(
  currentQuery: LocationQuery,
  updates: Partial<Record<BlogQueryKey, string>>,
): LocationQueryRaw {
  const nextQuery: LocationQueryRaw = { ...currentQuery };
  for (const [key, value] of Object.entries(updates) as [BlogQueryKey, string][]) {
    const norm = value.trim();
    if (!norm || (key === "sort" && norm === DEFAULT_SORT)) delete nextQuery[key];
    else nextQuery[key] = norm;
  }
  return nextQuery;
}

export function useBlogQueryState() {
  const route = useRoute();
  const router = useRouter();
  const routeName = () => (typeof route.name === "string" ? route.name : "blog");

  const replaceQuery = (updates: Partial<Record<BlogQueryKey, string>>) =>
    router.replace({
      name: routeName(),
      params: route.params,
      query: buildNextQuery(route.query, updates),
      hash: route.hash,
    });

  const queryField = (key: Exclude<BlogQueryKey, "sort">, kind: "search" | "filter") =>
    computed({
      get: () => {
        const raw = readQueryValue(route.query[key]);
        return kind === "search" ? sanitizeSearchQuery(raw) : sanitizeFilterValue(raw);
      },
      set: (value: string) => {
        void replaceQuery({ [key]: value });
      },
    });

  const searchQuery = queryField("q", "search");
  const selectedType = queryField("type", "filter");
  const selectedCategory = queryField("category", "filter");
  const selectedTag = queryField("tag", "filter");
  const sortKey = computed<BlogSortKey>({
    get: () => {
      const value = readQueryValue(route.query.sort);
      return SORT_KEYS.has(value) ? (value as BlogSortKey) : DEFAULT_SORT;
    },
    set: (value) => {
      void replaceQuery({ sort: value });
    },
  });

  const filters = computed<BlogFilters>(() => ({
    query: searchQuery.value,
    type: selectedType.value,
    category: selectedCategory.value,
    tag: selectedTag.value,
  }));

  const activeQuery = computed<LocationQueryRaw>(() =>
    buildNextQuery(
      {},
      {
        q: searchQuery.value,
        type: selectedType.value,
        category: selectedCategory.value,
        tag: selectedTag.value,
        sort: sortKey.value,
      },
    ),
  );
  const hasActiveFilters = computed(() => Object.keys(activeQuery.value).length > 0);
  const clearFilters = () =>
    router.replace({
      name: routeName(),
      params: route.params,
      query: { topic: route.query.topic, series: route.query.series },
      hash: route.hash,
    });

  return {
    searchQuery,
    selectedType,
    selectedCategory,
    selectedTag,
    sortKey,
    filters,
    activeQuery,
    hasActiveFilters,
    clearFilters,
  };
}
