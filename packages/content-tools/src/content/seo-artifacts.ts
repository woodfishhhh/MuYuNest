import type { GeneratedPostIndexEntry } from "./build-site-content.js";

export const DEFAULT_SITE_ORIGIN = "https://blog.woodfish.site";
export const DEFAULT_SITE_TITLE = "WoodFishNest | 木鱼的鱼窝";
export const DEFAULT_SITE_DESCRIPTION = "木鱼的鱼窝 | Vue-powered immersive 3D blog experience.";

const STATIC_SITEMAP_PATHS = ["/", "/blog", "/works", "/author", "/friend"] as const;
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

export function buildSiteAbsoluteUrl(
  routePath: string,
  options: Pick<SeoArtifactOptions, "siteOrigin" | "siteBasePath"> = {},
): string {
  const origin =
    (options.siteOrigin ?? DEFAULT_SITE_ORIGIN).trim().replace(/\/+$/, "") || DEFAULT_SITE_ORIGIN;
  const rawBase = (options.siteBasePath ?? "/").trim();
  const basePath =
    !rawBase || rawBase === "/"
      ? "/"
      : `${rawBase.startsWith("/") ? "" : "/"}${rawBase}${rawBase.endsWith("/") ? "" : "/"}`;
  const cleanRoute = routePath.replace(/^\/+/, "");
  return `${origin}${basePath}${cleanRoute}`;
}

function parseIsoDate(value: string | undefined): Date | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function findLatestPostDate(postIndex: readonly GeneratedPostIndexEntry[]): Date | null {
  let latest: Date | null = null;
  for (const post of postIndex) {
    const parsed = parseIsoDate(post.publishedAt);
    if (parsed && (!latest || parsed.getTime() > latest.getTime())) latest = parsed;
  }
  return latest;
}

export function buildRobotsTxt(
  options: Pick<SeoArtifactOptions, "siteOrigin" | "siteBasePath"> = {},
): string {
  return `User-agent: *\nAllow: /\nDisallow: /analytics/\nDisallow: /api/\n\nSitemap: ${buildSiteAbsoluteUrl("sitemap.xml", options)}\n`;
}

export function buildSitemapXml(
  postIndex: readonly GeneratedPostIndexEntry[],
  options: Pick<SeoArtifactOptions, "siteOrigin" | "siteBasePath"> = {},
): string {
  const latestLastMod = findLatestPostDate(postIndex)?.toISOString().slice(0, 10) ?? null;
  const urlBlock = (routePath: string, lastMod: string | null) =>
    `  <url>\n    <loc>${escapeXml(buildSiteAbsoluteUrl(routePath, options))}</loc>${lastMod ? `\n    <lastmod>${lastMod}</lastmod>` : ""}\n  </url>`;

  const entries = [
    ...STATIC_SITEMAP_PATHS.map((p) =>
      urlBlock(p, p === "/" || p === "/blog" ? latestLastMod : null),
    ),
    ...postIndex.map((post) =>
      urlBlock(
        `posts/${encodeURIComponent(post.canonicalSlug)}`,
        parseIsoDate(post.publishedAt)?.toISOString().slice(0, 10) ?? null,
      ),
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join("\n")}\n</urlset>\n`;
}

export function buildRssXml(
  postIndex: readonly GeneratedPostIndexEntry[],
  options: SeoArtifactOptions = {},
): string {
  const latestDate = findLatestPostDate(postIndex);
  const items = postIndex.map((post) => {
    const postUrl = escapeXml(
      buildSiteAbsoluteUrl(`posts/${encodeURIComponent(post.canonicalSlug)}`, options),
    );
    const parsedDate = parseIsoDate(post.publishedAt);
    const categories = post.categories
      .map((c) => c.trim())
      .filter(Boolean)
      .map((c) => `      <category>${escapeXml(c)}</category>`)
      .join("\n");
    return [
      "    <item>",
      `      <title>${escapeXml(post.title)}</title>`,
      `      <link>${postUrl}</link>`,
      `      <guid isPermaLink="true">${postUrl}</guid>`,
      ...(parsedDate ? [`      <pubDate>${parsedDate.toUTCString()}</pubDate>`] : []),
      `      <description>${escapeXml(post.excerpt)}</description>`,
      ...(categories ? [categories] : []),
      "    </item>",
    ].join("\n");
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeXml(options.siteTitle ?? DEFAULT_SITE_TITLE)}</title>`,
    `    <link>${escapeXml(buildSiteAbsoluteUrl("/", options))}</link>`,
    `    <description>${escapeXml(options.siteDescription ?? DEFAULT_SITE_DESCRIPTION)}</description>`,
    "    <language>zh-CN</language>",
    ...(latestDate ? [`    <lastBuildDate>${latestDate.toUTCString()}</lastBuildDate>`] : []),
    `    <atom:link href="${escapeXml(buildSiteAbsoluteUrl("rss.xml", options))}" rel="self" type="application/rss+xml" />`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}
