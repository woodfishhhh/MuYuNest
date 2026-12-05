import type { GeneratedPostIndexEntry } from "./build-site-content.js";

export const DEFAULT_SITE_ORIGIN = "https://blog.woodfish.site";
export const DEFAULT_SITE_TITLE = "WoodFishNest | 木鱼的鱼窝";
export const DEFAULT_SITE_DESCRIPTION = "木鱼的鱼窝 | Vue-powered immersive 3D blog experience.";

const STATIC_SITEMAP_PATHS = ["/", "/blog", "/works", "/author", "/friend"] as const;
// XML 1.0 forbids NUL and ASCII control chars except TAB (0x09), LF (0x0A), CR (0x0D).
const ILLEGAL_XML_CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

export interface SeoArtifactOptions {
  siteOrigin?: string;
  siteBasePath?: string;
  siteTitle?: string;
  siteDescription?: string;
}

export function escapeXml(value: string): string {
  return value
    .replace(ILLEGAL_XML_CONTROL_CHARS, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function normalizeSiteOrigin(origin = DEFAULT_SITE_ORIGIN): string {
  return origin.trim().replace(/\/+$/, "") || DEFAULT_SITE_ORIGIN;
}

function normalizeBasePath(basePath = "/"): string {
  const trimmed = basePath.trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

export function buildSiteAbsoluteUrl(
  routePath: string,
  options: Pick<SeoArtifactOptions, "siteOrigin" | "siteBasePath"> = {},
): string {
  const origin = normalizeSiteOrigin(options.siteOrigin);
  const basePath = normalizeBasePath(options.siteBasePath);
  const cleanRoute = routePath.replace(/^\/+/, "");
  if (!cleanRoute) return `${origin}${basePath}`;
  return `${origin}${basePath}${cleanRoute}`;
}

function parseIsoDate(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatSitemapLastMod(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function findLatestPostDate(postIndex: readonly GeneratedPostIndexEntry[]): Date | null {
  let latest: Date | null = null;
  for (const post of postIndex) {
    const parsed = parseIsoDate(post.publishedAt);
    if (parsed && (!latest || parsed.getTime() > latest.getTime())) {
      latest = parsed;
    }
  }
  return latest;
}

export function buildRobotsTxt(options: Pick<SeoArtifactOptions, "siteOrigin" | "siteBasePath"> = {}): string {
  const sitemapUrl = buildSiteAbsoluteUrl("sitemap.xml", options);
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /analytics/",
    "Disallow: /api/",
    "",
    `Sitemap: ${sitemapUrl}`,
    "",
  ].join("\n");
}

export function buildSitemapXml(
  postIndex: readonly GeneratedPostIndexEntry[],
  options: Pick<SeoArtifactOptions, "siteOrigin" | "siteBasePath"> = {},
): string {
  const latestDate = findLatestPostDate(postIndex);
  const latestLastMod = latestDate ? formatSitemapLastMod(latestDate) : null;

  const entries: string[] = [];

  for (const routePath of STATIC_SITEMAP_PATHS) {
    const loc = escapeXml(buildSiteAbsoluteUrl(routePath, options));
    const lines = ["  <url>", `    <loc>${loc}</loc>`];
    if (latestLastMod && (routePath === "/" || routePath === "/blog")) {
      lines.push(`    <lastmod>${latestLastMod}</lastmod>`);
    }
    lines.push("  </url>");
    entries.push(lines.join("\n"));
  }

  for (const post of postIndex) {
    const encodedSlug = encodeURIComponent(post.canonicalSlug);
    const loc = escapeXml(buildSiteAbsoluteUrl(`posts/${encodedSlug}`, options));
    const parsedDate = parseIsoDate(post.publishedAt);
    const lines = ["  <url>", `    <loc>${loc}</loc>`];
    if (parsedDate) {
      lines.push(`    <lastmod>${formatSitemapLastMod(parsedDate)}</lastmod>`);
    }
    lines.push("  </url>");
    entries.push(lines.join("\n"));
  }

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}

export function buildRssXml(
  postIndex: readonly GeneratedPostIndexEntry[],
  options: SeoArtifactOptions = {},
): string {
  const siteTitle = escapeXml(options.siteTitle ?? DEFAULT_SITE_TITLE);
  const siteDescription = escapeXml(options.siteDescription ?? DEFAULT_SITE_DESCRIPTION);
  const homeUrl = escapeXml(buildSiteAbsoluteUrl("/", options));
  const feedUrl = escapeXml(buildSiteAbsoluteUrl("rss.xml", options));
  const latestDate = findLatestPostDate(postIndex);

  const channelLines = [
    "  <channel>",
    `    <title>${siteTitle}</title>`,
    `    <link>${homeUrl}</link>`,
    `    <description>${siteDescription}</description>`,
    "    <language>zh-CN</language>",
  ];

  if (latestDate) {
    channelLines.push(`    <lastBuildDate>${latestDate.toUTCString()}</lastBuildDate>`);
  }

  channelLines.push(`    <atom:link href="${feedUrl}" rel="self" type="application/rss+xml" />`);

  for (const post of postIndex) {
    const encodedSlug = encodeURIComponent(post.canonicalSlug);
    const postUrl = escapeXml(buildSiteAbsoluteUrl(`posts/${encodedSlug}`, options));
    const parsedDate = parseIsoDate(post.publishedAt);
    const itemLines = [
      "    <item>",
      `      <title>${escapeXml(post.title)}</title>`,
      `      <link>${postUrl}</link>`,
      `      <guid isPermaLink="true">${postUrl}</guid>`,
    ];
    if (parsedDate) {
      itemLines.push(`      <pubDate>${parsedDate.toUTCString()}</pubDate>`);
    }
    itemLines.push(`      <description>${escapeXml(post.excerpt)}</description>`);
    for (const category of post.categories) {
      const trimmed = category.trim();
      if (trimmed) {
        itemLines.push(`      <category>${escapeXml(trimmed)}</category>`);
      }
    }
    itemLines.push("    </item>");
    channelLines.push(itemLines.join("\n"));
  }

  channelLines.push("  </channel>");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    ...channelLines,
    "</rss>",
    "",
  ].join("\n");
}
