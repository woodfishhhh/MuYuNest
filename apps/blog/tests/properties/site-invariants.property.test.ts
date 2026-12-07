import { describe, expect, it } from "vite-plus/test";

import { normalizeRotationForTween, shouldTweenRotation } from "@/components/scene/hypercube-rotation";
import { createAdaptivePixelRatio, getScenePixelRatioCap } from "@/components/scene/scene-frame-budget";
import { resolveSceneWarpPulse, sampleSceneWarpPulse } from "@/components/scene/scene-warp-pulse";
import { filterBlogPosts, sortBlogPosts } from "@/content/blog-hub";
import { normalizeContentPayload } from "@/content/content-url-normalizer";
import { normalizeDocsLinks } from "@/content/docs-links";
import { buildDocsNavigation } from "@/content/docs-navigation";
import type { PostSummary } from "@/types/content";
import {
  AUTHOR_SCREEN_COUNT,
  getAuthorRoutePath,
  isAuthorRoutePath,
  resolveAuthorPage,
} from "@/utils/author-route";
import { validateFriendLinkInput } from "@/utils/friend-link-issue";
import { isSafeUrl, sanitizeSearchQuery, sanitizeSlug } from "@/utils/input-validator";
import { resolveMagneticPointerFrame } from "@/utils/magnetic-pointer";

import { arb, forAll } from "./pbt";

describe("Site-wide core property-based invariants", () => {
  it("S1: isSafeUrl rejects all private IPv4/IPv6/loopback/metadata/non-HTTP URLs and accepts public HTTP(S)", () => {
    const octet = arb.integer(0, 255);
    const privateUrls = arb.pick(
      arb.map(arb.record({ b: octet, c: octet, d: octet }), ({ b, c, d }) => `http://10.${b}.${c}.${d}/`),
      arb.map(arb.record({ b: octet, c: octet, d: octet }), ({ b, c, d }) => `http://127.${b}.${c}.${d}/`),
      arb.map(
        arb.record({ b: arb.integer(16, 31), c: octet, d: octet }),
        ({ b, c, d }) => `http://172.${b}.${c}.${d}/`,
      ),
      arb.map(arb.record({ c: octet, d: octet }), ({ c, d }) => `http://192.168.${c}.${d}/`),
      arb.map(arb.record({ c: octet, d: octet }), ({ c, d }) => `http://169.254.${c}.${d}/`),
      arb.map(
        arb.record({ b: arb.integer(64, 127), c: octet, d: octet }),
        ({ b, c, d }) => `http://100.${b}.${c}.${d}/`,
      ),
      arb.oneOf(
        "http://[::1]/",
        "https://[::1]:8443/admin",
        "http://[::]/",
        "http://[fc00::1]/",
        "http://[fd12:3456::1]/",
        "http://[fe80::1]/",
        "http://[::ffff:127.0.0.1]/",
        "http://[::ffff:10.0.0.1]/",
        "http://[::ffff:192.168.1.1]/",
        "http://[::ffff:0:127.0.0.1]/",
        "http://[::127.0.0.1]/",
        "http://[::10.0.0.1]/",
        "http://[64:ff9b::10.0.0.1]/",
        "http://[64:ff9b::127.0.0.1]/",
        "http://[64:ff9b:1::1]/",
        "https://trusted.com@evil.com/",
        "https://user:pass@example.com/",
        "http://localhost/",
        "http://localhost./",
        "https://sub.localhost/test",
        "javascript:alert(1)",
        "data:text/html,<h1>x</h1>",
        "file:///etc/passwd",
      ),
    );

    forAll(privateUrls, (url) => {
      expect(isSafeUrl(url)).toBe(false);
    }, { runs: 240 });

    // Regression for P0-1: public hostnames starting with fc/fd/fe must NEVER be flagged as IPv6 ULA/link-local
    for (const allowed of [
      "https://fdroid.org/",
      "https://fc2.com/",
      "https://feathersjs.com/",
      "https://feature.dev/",
      "https://february.io/",
      "https://fcc.gov/",
      "https://[2001:4860:4860::8888]/",
    ]) {
      expect(isSafeUrl(allowed)).toBe(true);
    }

    const publicUrls = arb.record({
      proto: arb.oneOf("http", "https"),
      prefix: arb.oneOf("", "fc", "fd", "fe", "fe8", "fea"),
      label: arb.string("abcdefghijklmnopqrstuvwxyz0123456789", 2, 10),
      tld: arb.oneOf("site", "com", "org", "dev", "io"),
      path: arb.string("abcdefghijklmnopqrstuvwxyz0123456789-/_", 0, 20),
    });

    forAll(publicUrls, ({ proto, prefix, label, tld, path }) => {
      expect(isSafeUrl(`${proto}://${prefix}${label}.${tld}/${path}`)).toBe(true);
    });
  });

  it("S2: validateFriendLinkInput is invariant under outer whitespace trimming (including blank avatarUrl)", () => {
    const pad = arb.oneOf("", " ", "  ", "\t ");
    const input = arb.record({
      padL: pad,
      padR: pad,
      siteName: arb.oneOf("", "   ", "WoodFish"),
      siteUrl: arb.oneOf("https://blog.woodfish.site/", "http://[::1]/", ""),
      friendPageUrl: arb.oneOf("https://example.org/friends", "javascript:void(0)"),
      avatarUrl: arb.oneOf("", "   ", "https://example.org/a.png", "http://172.20.0.1/a.png"),
      description: arb.oneOf("", "  ", "Hello"),
      contact: arb.oneOf("", "@woodfish"),
      reciprocalLinkConfirmed: arb.boolean(),
    });

    forAll(input, ({ padL, padR, ...fields }) => {
      const padded = {
        ...fields,
        siteName: `${padL}${fields.siteName}${padR}`,
        siteUrl: `${padL}${fields.siteUrl}${padR}`,
        friendPageUrl: `${padL}${fields.friendPageUrl}${padR}`,
        avatarUrl: `${padL}${fields.avatarUrl}${padR}`,
        description: `${padL}${fields.description}${padR}`,
        contact: `${padL}${fields.contact}${padR}`,
      };
      const trimmed = {
        ...fields,
        siteName: fields.siteName.trim(),
        siteUrl: fields.siteUrl.trim(),
        friendPageUrl: fields.friendPageUrl.trim(),
        avatarUrl: fields.avatarUrl.trim(),
        description: fields.description.trim(),
        contact: fields.contact.trim(),
      };
      const a = validateFriendLinkInput(padded);
      const b = validateFriendLinkInput(trimmed);
      expect(a).toEqual(b);
      expect(a.isValid).toBe(a.invalidFields.length === 0);
    });
  });

  it("S3: getAuthorRoutePath always produces a valid author route even for NaN / Infinity / out-of-range inputs", () => {
    const pageArb = arb.pick(
      arb.oneOf(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0, -5, 999),
      arb.float(-10, 10),
    );
    const pathArb = arb.oneOf("/author", "/author/2", "/3", "/1/", "/works", "/");

    forAll(arb.record({ page: pageArb, currentPath: pathArb }), ({ page, currentPath }) => {
      const next = getAuthorRoutePath(page, currentPath);
      expect(isAuthorRoutePath(next)).toBe(true);
      const num = next.split("/").pop()!;
      const resolved = resolveAuthorPage(num);
      expect(resolved).toBeGreaterThanOrEqual(1);
      expect(resolved).toBeLessThanOrEqual(AUTHOR_SCREEN_COUNT);
    });
  });

  it("S4: normalizeContentPayload is idempotent and never leaks protocol-relative // or backslash URLs", () => {
    const baseArb = arb.oneOf(
      "/",
      "",
      "//",
      "///",
      "\\/",
      "\\\\",
      "\\evil.com",
      "/a\\b/",
      "\\blog\\/",
      "/blog/",
      "blog",
      "///blog///",
      "/a/b/",
    );
    const pathArb = arb.map(
      arb.string("abcdefghijklmnopqrstuvwxyz0123456789-_.", 1, 16),
      (s) => `/${s}`,
    );

    forAll(arb.record({ base: baseArb, path: pathArb }), ({ base, path }) => {
      const once = normalizeContentPayload(path, base);
      const twice = normalizeContentPayload(once, base);
      expect(twice).toBe(once);
      expect(once.startsWith("//")).toBe(false);
      expect(once.startsWith("/\\")).toBe(false);
      expect(once.includes("\\")).toBe(false);
    });
  });

  it("S5: normalizeDocsLinks fast-path never skips case-insensitive blog.woodfish.site/posts/ rewrites", () => {
    const post: PostSummary = {
      canonicalSlug: "go-basics",
      aliases: ["Go 基础"],
      title: "Go 基础",
      publishedAt: "2025-12-01T00:00:00.000Z",
      publishedLabel: "Dec 1, 2025",
      excerpt: "Go",
      type: "Tutorial",
      searchText: "go",
      readingMinutes: 5,
      coverImage: null,
      categories: ["编程语言"],
      tags: ["Go"],
    };
    const topics = buildDocsNavigation([post]);
    const hostCase = arb.oneOf(
      "blog.woodfish.site",
      "BLOG.WOODFISH.SITE",
      "Blog.WoodFish.Site",
      "BLOG.woodfish.SITE",
    );

    forAll(hostCase, (host) => {
      const html = `<a href="https://${host}/posts/go-basics#intro">Go</a>`;
      const out = normalizeDocsLinks(html, "go-basics", topics);
      expect(out).toContain('href="/posts/go-basics#intro"');
      expect(out).not.toContain(host);
    }, { runs: 20 });
  });

  it("S6: normalizeRotationForTween finds the shortest geodesic arc within [-pi, pi] congruent mod 2pi", () => {
    const TAU = Math.PI * 2;
    const angle = arb.float(-500, 500);
    const vec3 = arb.record({ x: angle, y: angle, z: angle });

    forAll(arb.record({ current: vec3, target: vec3 }), ({ current, target }) => {
      const norm = normalizeRotationForTween(current, target);
      for (const axis of ["x", "y", "z"] as const) {
        const diff = norm[axis] - target[axis];
        expect(Math.abs(diff)).toBeLessThanOrEqual(Math.PI + 1e-9);
        const turns = (norm[axis] - current[axis]) / TAU;
        expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-7);
      }
      expect(shouldTweenRotation(target, target)).toBe(false);
    });
  });

  it("S7: createAdaptivePixelRatio stays bounded within [min(1, cap), cap] and caps oscillations", () => {
    const input = arb.record({
      dpr: arb.float(0.5, 4),
      intervals: arb.array(arb.float(0.004, 0.08), 20, 120),
    });

    forAll(input, ({ dpr, intervals }) => {
      const cap = getScenePixelRatioCap(dpr);
      expect(cap).toBeGreaterThan(0);
      expect(cap).toBeLessThanOrEqual(2);
      const minBound = Math.min(1, cap);
      const adaptive = createAdaptivePixelRatio(cap);

      let prev = adaptive.value;
      let lastDir = 0;
      let dirChanges = 0;
      for (const dt of intervals) {
        const next = adaptive.sample(dt);
        expect(adaptive.value).toBeGreaterThanOrEqual(minBound - 1e-9);
        expect(adaptive.value).toBeLessThanOrEqual(cap + 1e-9);
        if (next !== null && next !== prev) {
          const dir = next > prev ? 1 : -1;
          if (lastDir !== 0 && dir !== lastDir) dirChanges += 1;
          lastDir = dir;
          prev = next;
        }
      }
      expect(dirChanges).toBeLessThanOrEqual(3);
    });
  });

  it("S8: Scene warp pulses are antisymmetric across panels and compactly supported in (0, duration)", () => {
    const panels = ["home", "works", "blog", "author", "friend"] as const;
    const pair = arb.record({
      from: arb.oneOf(...panels),
      to: arb.oneOf(...panels),
      age: arb.float(-0.5, 2.0),
    });

    forAll(pair, ({ from, to, age }) => {
      const forward = resolveSceneWarpPulse(from, to);
      const backward = resolveSceneWarpPulse(to, from);
      if (from === to) {
        expect(forward).toBeNull();
        expect(backward).toBeNull();
        return;
      }
      expect(forward).not.toBeNull();
      expect(backward).not.toBeNull();
      expect(forward!.direction).toBe(-backward!.direction);
      expect(forward!.strength).toBeCloseTo(backward!.strength, 10);
      expect(forward!.duration).toBe(backward!.duration);

      const sample = sampleSceneWarpPulse(forward!, age);
      if (age <= 0 || age >= forward!.duration) {
        expect(sample).toBe(0);
      } else {
        expect(Math.sign(sample)).toBe(forward!.direction);
        expect(Math.abs(sample)).toBeLessThanOrEqual(forward!.strength + 1e-12);
      }
    });
  });

  it("S9: filterBlogPosts preserves subset closure, facet monotonicity, and cache mutation isolation", () => {
    const types = ["Tutorial", "Notes", "Guide"] as const;
    const categories = ["前端开发", "后端开发", "工程实践"] as const;
    const tags = ["Vue", "Go", "Three", "SQL"] as const;
    const postArb = arb.record({
      slug: arb.string("abcdef0123456789", 4, 10),
      title: arb.oneOf("Vue 源码", "Go 并发", "Three 渲染", "SQL 索引"),
      type: arb.oneOf(...types),
      category: arb.oneOf(...categories),
      tag: arb.oneOf(...tags),
      readingMinutes: arb.integer(1, 30),
    });

    forAll(
      arb.record({
        raw: arb.array(postArb, 1, 10),
        type: arb.oneOf("", ...types),
        category: arb.oneOf("", ...categories),
        tag: arb.oneOf("", ...tags),
        query: arb.oneOf("", "Vue", "Go", "Three", "missing"),
      }),
      ({ raw, type, category, tag, query }) => {
        const posts: PostSummary[] = raw.map((r, i) => ({
          canonicalSlug: `${r.slug}-${i}`,
          aliases: [],
          title: r.title,
          publishedAt: `2025-12-${String((i % 28) + 1).padStart(2, "0")}T00:00:00.000Z`,
          publishedLabel: "Dec 2025",
          excerpt: r.title,
          type: r.type,
          searchText: `${r.title} ${r.category} ${r.tag}`,
          readingMinutes: r.readingMinutes,
          coverImage: null,
          categories: [r.category],
          tags: [r.tag],
        }));

        const sorted = sortBlogPosts(posts, "latest");
        const broad = filterBlogPosts(sorted, { query });
        const narrow = filterBlogPosts(sorted, { query, type, category, tag });
        const slugSet = new Set(posts.map((p) => p.canonicalSlug));

        expect(narrow.length).toBeLessThanOrEqual(broad.length);
        expect(narrow.every((p) => slugSet.has(p.canonicalSlug))).toBe(true);

        const snapLen = narrow.length;
        narrow.pop();
        expect(filterBlogPosts(sorted, { query, type, category, tag })).toHaveLength(snapLen);
      },
    );
  });

  it("S10: Sanitizers are idempotent and bounded, and magnetic pointer frames enforce minimum dimensions", () => {
    const rawStr = arb.string("abcABC0123 \t\n\r\x00\x1f%20中文-_", 0, 260);
    forAll(rawStr, (raw) => {
      const q = sanitizeSearchQuery(raw);
      expect(q.length).toBeLessThanOrEqual(200);
      expect(/\p{Cc}/u.test(q)).toBe(false);
      expect(sanitizeSearchQuery(q)).toBe(q);

      const s = sanitizeSlug(raw);
      expect(s.length).toBeLessThanOrEqual(200);
      expect(/\p{Cc}/u.test(s)).toBe(false);
    });

    const rect = arb.record({
      px: arb.float(-500, 2000),
      py: arb.float(-500, 2000),
      left: arb.float(0, 1200),
      top: arb.float(0, 800),
      width: arb.float(1, 400),
      height: arb.float(1, 200),
    });
    forAll(rect, ({ px, py, left, top, width, height }) => {
      const free = resolveMagneticPointerFrame({ x: px, y: py }, null);
      expect(free.width).toBe(7);
      expect(free.height).toBe(7);
      expect(free.x).toBe(px);
      expect(free.y).toBe(py);

      const framed = resolveMagneticPointerFrame(
        { x: px, y: py },
        { key: "k", left, top, width, height },
      );
      expect(framed.width).toBeGreaterThanOrEqual(24);
      expect(framed.height).toBeGreaterThanOrEqual(24);
      expect(framed.radius).toBeGreaterThanOrEqual(4);
    });
  });
});
