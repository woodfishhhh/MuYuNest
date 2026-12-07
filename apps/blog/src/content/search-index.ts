import type { PostSummary, WorkProjectData } from "@/types/content";
import { getWorkDetail, getWorkProjects } from "./works";

export type CommandItemGroup = "works" | "actions" | "posts";

export interface CommandItem {
  id: string;
  group: CommandItemGroup;
  title: string;
  subtitle: string;
  badge: string;
  searchHaystack: string;
  titleLower: string;
  keywordsLower: string;
  action:
    | { kind: "work"; slug: string }
    | { kind: "post"; slug: string }
    | { kind: "route"; name: string }
    | { kind: "toggle-theme" }
    | { kind: "toggle-works-view" };
}

function normalize(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let j = 0;
  for (let i = 0; i < haystack.length && j < needle.length; i++) {
    if (haystack[i] === needle[j]) j++;
  }
  return j === needle.length;
}

export function buildStaticCommandItems(works: WorkProjectData[] = getWorkProjects()): CommandItem[] {
  const workItems: CommandItem[] = works.map((work) => {
    const detail = getWorkDetail(work.slug);
    const keywords = [work.slug, work.kind, detail?.subtitle ?? "", ...(detail?.keywords ?? [])];
    const titleLower = normalize(work.name);
    const keywordsLower = normalize(keywords.join(" "));
    return {
      id: `work:${work.slug}`,
      group: "works",
      title: work.name,
      subtitle: detail?.subtitle || work.description,
      badge: work.kind.toUpperCase(),
      titleLower,
      keywordsLower,
      searchHaystack: normalize(`${work.name} ${keywords.join(" ")} ${work.description}`),
      action: { kind: "work", slug: work.slug },
    };
  });

  const navActions: CommandItem[] = [
    {
      id: "route:home",
      group: "actions",
      title: "返回首页 · Home",
      subtitle: "3D 超立方体 / 莫比乌斯带与星空卡片",
      badge: "ROUTE",
      titleLower: "返回首页 home",
      keywordsLower: "home index 首页 3d hypercube mobius",
      searchHaystack: "返回首页 home index 3d 超立方体 莫比乌斯带",
      action: { kind: "route", name: "home" },
    },
    {
      id: "route:works",
      group: "actions",
      title: "作品空间 · Works",
      subtitle: "探索 FileTomb、WoodFishNest 与全部项目",
      badge: "ROUTE",
      titleLower: "作品空间 works",
      keywordsLower: "works projects 作品 项目 orbit case",
      searchHaystack: "作品空间 works projects 作品 项目 filetomb",
      action: { kind: "route", name: "works" },
    },
    {
      id: "route:blog",
      group: "actions",
      title: "技术知识库 · Blog",
      subtitle: "浏览全部分类、系列与技术笔记",
      badge: "ROUTE",
      titleLower: "技术知识库 blog",
      keywordsLower: "blog docs articles 博客 文章 知识库",
      searchHaystack: "技术知识库 blog docs articles 博客 文章",
      action: { kind: "route", name: "blog" },
    },
    {
      id: "route:author",
      group: "actions",
      title: "关于作者 · Author",
      subtitle: "四屏叙事、技能胶囊与联系方式",
      badge: "ROUTE",
      titleLower: "关于作者 author",
      keywordsLower: "author about 关于 作者 木鱼",
      searchHaystack: "关于作者 author about 木鱼 技能",
      action: { kind: "route", name: "author" },
    },
    {
      id: "route:friend",
      group: "actions",
      title: "邻居星球 · Friend",
      subtitle: "友情链接与随机前往",
      badge: "ROUTE",
      titleLower: "邻居星球 friend",
      keywordsLower: "friend friends links 友链 邻居星球",
      searchHaystack: "邻居星球 friend friends links 友链",
      action: { kind: "route", name: "friend" },
    },
    {
      id: "action:theme",
      group: "actions",
      title: "切换昼夜主题",
      subtitle: "在夜幕超立方体与昼间莫比乌斯带之间切换",
      badge: "ACTION",
      titleLower: "切换昼夜主题",
      keywordsLower: "theme dark light night day 主题 昼夜 夜间 日间",
      searchHaystack: "切换昼夜主题 theme dark light night day 夜间 日间",
      action: { kind: "toggle-theme" },
    },
    {
      id: "action:works-view",
      group: "actions",
      title: "切换 Works 视图（Orbit / Case）",
      subtitle: "在 3D 环绕轨道与整齐网格视图间切换",
      badge: "ACTION",
      titleLower: "切换 works 视图 orbit case",
      keywordsLower: "orbit case layout 轨道 网格 作品视图",
      searchHaystack: "切换 works 视图 orbit case layout 轨道 网格",
      action: { kind: "toggle-works-view" },
    },
  ];

  return [...workItems, ...navActions];
}

export function buildPostCommandItems(posts: PostSummary[]): CommandItem[] {
  return posts.map((post) => {
    const titleLower = normalize(post.title);
    const meta = [...post.categories, ...post.tags, post.type, post.canonicalSlug].join(" ");
    const keywordsLower = normalize(meta);
    return {
      id: `post:${post.canonicalSlug}`,
      group: "posts",
      title: post.title,
      subtitle: `${post.categories[0] ?? "笔记"} · ${post.readingMinutes} 分钟阅读 · ${post.publishedAt.slice(0, 10)}`,
      badge: post.type.toUpperCase(),
      titleLower,
      keywordsLower,
      searchHaystack: normalize(`${post.title} ${meta} ${post.excerpt}`),
      action: { kind: "post", slug: post.canonicalSlug },
    };
  });
}

export function searchCommandItems(
  items: readonly CommandItem[],
  rawQuery: string,
  limit = 16,
): CommandItem[] {
  const safeLimit = Math.max(1, Math.floor(limit));
  const query = normalize(rawQuery);
  if (!query) {
    const works = items.filter((item) => item.group === "works");
    const actions = items.filter((item) => item.group === "actions").slice(0, 5);
    const posts = items.filter((item) => item.group === "posts").slice(0, 4);
    return [...works, ...actions, ...posts].slice(0, safeLimit);
  }

  const terms = query.split(" ");
  const scored: { item: CommandItem; score: number }[] = [];

  for (const item of items) {
    let score = 0;
    let matchedAll = true;

    for (const term of terms) {
      if (item.titleLower.startsWith(term)) {
        score += 100;
      } else if (item.titleLower.includes(term)) {
        score += 65;
      } else if (item.keywordsLower.includes(term)) {
        score += 50;
      } else if (item.searchHaystack.includes(term)) {
        score += 25;
      } else if (term.length >= 2 && isSubsequence(term, item.titleLower)) {
        score += 12;
      } else {
        matchedAll = false;
        break;
      }
    }

    if (matchedAll && score > 0) {
      if (item.group === "works") score += 8;
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, safeLimit).map((entry) => entry.item);
}
