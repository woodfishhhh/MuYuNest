import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { GeneratedPostIndexEntry } from "../src/content/build-site-content.js";
import {
  buildRobotsTxt,
  buildRssXml,
  buildSitemapXml,
  escapeXml,
} from "../src/content/seo-artifacts.js";
import { generateContent } from "../src/generate-content.js";

function makePost(overrides: Partial<GeneratedPostIndexEntry> = {}): GeneratedPostIndexEntry {
  return {
    canonicalSlug: "sample-post",
    aliases: [],
    title: "Sample Post",
    publishedAt: "2026-04-02T00:00:00.000Z",
    publishedLabel: "Apr 02, 2026",
    excerpt: "Sample excerpt",
    type: "Notes",
    searchText: "Sample Post Sample excerpt",
    readingMinutes: 3,
    coverImage: null,
    categories: ["前端开发"],
    tags: ["Vue"],
    ...overrides,
  };
}

let tempRoot = "";

afterEach(async () => {
  if (tempRoot) {
    await rm(tempRoot, { force: true, recursive: true });
    tempRoot = "";
  }
});

describe("SEO artifacts generation", () => {
  it("escapes XML entities and strips illegal XML 1.0 control characters", () => {
    expect(escapeXml(`A & B <tag attr="1" '2'>\u0000\u0007ok\n`)).toBe(
      "A &amp; B &lt;tag attr=&quot;1&quot; &apos;2&apos;&gt;ok\n",
    );
  });

  it("generates robots.txt pointing to sitemap.xml and blocking private paths", () => {
    const robots = buildRobotsTxt({ siteOrigin: "https://blog.woodfish.site", siteBasePath: "/" });

    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Allow: /");
    expect(robots).toContain("Disallow: /analytics/");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Sitemap: https://blog.woodfish.site/sitemap.xml");
  });

  it("generates sitemap.xml with static routes, canonical post URLs, and XML escaping", () => {
    const sitemap = buildSitemapXml([
      makePost({
        canonicalSlug: "go-basics",
        publishedAt: "2026-10-17T00:00:00.000Z",
      }),
      makePost({
        canonicalSlug: "invalid-date-post",
        publishedAt: "not-a-date",
      }),
    ]);

    expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(sitemap).toContain("<loc>https://blog.woodfish.site/</loc>");
    expect(sitemap).toContain("<loc>https://blog.woodfish.site/blog</loc>");
    expect(sitemap).toContain("<loc>https://blog.woodfish.site/posts/go-basics</loc>");
    expect(sitemap).toContain("<lastmod>2026-10-17</lastmod>");
    expect(sitemap).toContain("<loc>https://blog.woodfish.site/posts/invalid-date-post</loc>");
    expect(sitemap).not.toContain("Invalid Date");
    expect(sitemap).not.toContain("NaN");
  });

  it("generates valid RSS 2.0 XML with strict escaping for special characters", () => {
    const rss = buildRssXml([
      makePost({
        canonicalSlug: "xml-safety",
        title: `C++ <Templates> & "Pointers" 'Test'`,
        excerpt: `Use a < b && c > d with "quotes" & 'apos'\u0000`,
        categories: ["后端 & 系统"],
        publishedAt: "2026-10-17T00:00:00.000Z",
      }),
    ]);

    expect(rss).toContain('<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">');
    expect(rss).toContain(
      '<atom:link href="https://blog.woodfish.site/rss.xml" rel="self" type="application/rss+xml" />',
    );
    expect(rss).toContain("<language>zh-CN</language>");
    expect(rss).toContain("<lastBuildDate>Sat, 17 Oct 2026 00:00:00 GMT</lastBuildDate>");
    expect(rss).toContain(
      "<title>C++ &lt;Templates&gt; &amp; &quot;Pointers&quot; &apos;Test&apos;</title>",
    );
    expect(rss).toContain(
      "<description>Use a &lt; b &amp;&amp; c &gt; d with &quot;quotes&quot; &amp; &apos;apos&apos;</description>",
    );
    expect(rss).toContain("<category>后端 &amp; 系统</category>");
    expect(rss).toContain('<guid isPermaLink="true">https://blog.woodfish.site/posts/xml-safety</guid>');
    expect(rss).not.toContain("\u0000");
  });

  it("writes robots.txt, sitemap.xml, and rss.xml into publicRoot during generateContent", async () => {
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "content-tools-seo-"));
    const appRoot = path.join(tempRoot, "blog");
    const postDir = path.join(appRoot, "content", "source", "myblog", "notes");
    const publicRoot = path.join(appRoot, "public");
    const generatedRoot = path.join(appRoot, "src", "generated");
    await mkdir(postDir, { recursive: true });

    await writeFile(
      path.join(postDir, "hello-seo.md"),
      [
        "---",
        'title: "SEO & RSS <Guide>"',
        "slug: hello-seo",
        "date: 2026-06-01",
        "categories:",
        "  - 工程化",
        "---",
        "",
        "正文摘要包含 <script> 与 & 符号。",
      ].join("\n"),
      "utf8",
    );

    await generateContent({
      appRoot,
      publicRoot,
      generatedRoot,
      siteBasePath: "/",
    });

    const [robots, sitemap, rss] = await Promise.all([
      readFile(path.join(publicRoot, "robots.txt"), "utf8"),
      readFile(path.join(publicRoot, "sitemap.xml"), "utf8"),
      readFile(path.join(publicRoot, "rss.xml"), "utf8"),
    ]);

    expect(robots).toContain("Sitemap: https://blog.woodfish.site/sitemap.xml");
    expect(sitemap).toContain("<loc>https://blog.woodfish.site/posts/hello-seo</loc>");
    expect(rss).toContain("<title>SEO &amp; RSS &lt;Guide&gt;</title>");
    expect(rss).toContain("<link>https://blog.woodfish.site/posts/hello-seo</link>");
  });
});
