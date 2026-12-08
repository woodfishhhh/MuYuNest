import fc from "fast-check";
import * as THREE from "three";
import { describe, expect, it } from "vitest";

import {
  computeCardHoverTilt,
  constrainOrbitToViewport,
  getWorksCaseGridSlot,
  resolveWorksCaseGridLayout,
} from "@/components/scene/works-orbit-cards";
import { computeCapsuleSpawnX } from "@/composables/useMatterCapsules";
import {
  filterBlogPosts,
  needsFullTextSearch,
  sortBlogPosts,
  type BlogSortKey,
} from "@/content/blog-hub";
import { normalizeContentPayload } from "@/content/content-url-normalizer";
import {
  buildDocsNavigation,
  findDocsPlacement,
  getDocsNeighbors,
} from "@/content/docs-navigation";
import seriesConfig from "@/content/docs-series.json";
import { visiblePostSummaries } from "@/content/post-visibility";
import { isDirectArticleSlug, safeDecodeSlug } from "@/content/posts";
import type { PostSummary } from "@/types/content";
import {
  AUTHOR_SCREEN_COUNT,
  getAuthorRoutePath,
  isAuthorRoutePath,
  resolveAuthorPage,
} from "@/utils/author-route";
import {
  isSafeUrl,
  sanitizeFilterValue,
  sanitizeSearchQuery,
  sanitizeSlug,
} from "@/utils/input-validator";

const hiddenSeriesSlug = seriesConfig.find((s) => s.hidden)?.slugs[0] ?? "hidden-guide";

const postArb = fc
  .record({
    slugCore: fc.stringMatching(/^[a-z0-9]{2,8}(?:-[a-z0-9]{2,6})?$/),
    title: fc.constantFrom(
      "Vue 源码分析",
      "C++ vector<int> 详解",
      "TypeScript Array<T> 进阶",
      "Go 并发模型",
      "SQL 索引与事务",
      "Three.js 渲染管线",
    ),
    excerpt: fc.constantFrom(
      "Promise<Result<T>> 异常处理与边界分析",
      "深入理解事件循环与微任务队列",
      "系统工程与性能基准调优",
    ),
    type: fc.constantFrom("Tutorial", "Notes", "Guide", "Essay"),
    categories: fc.array(fc.constantFrom("前端开发", "后端开发", "工程实践", "算法"), {
      minLength: 1,
      maxLength: 2,
    }),
    tags: fc.array(fc.constantFrom("Vue", "Go", "Three", "SQL", "TypeScript"), {
      minLength: 1,
      maxLength: 3,
    }),
    readingMinutes: fc.integer({ min: 1, max: 45 }),
    day: fc.integer({ min: 1, max: 28 }),
    corpus: fc.constantFrom(
      "circuit breaker retry backoff observability",
      "hypercube shader projection matrix",
      "distributed consensus raft snapshot",
      "garbage collector write barrier",
    ),
  })
  .map(
    (raw): { post: PostSummary; searchText: string } => ({
      post: {
        canonicalSlug: raw.slugCore,
        aliases: [`alias-${raw.slugCore}`],
        title: raw.title,
        publishedAt: `2026-05-${String(raw.day).padStart(2, "0")}T12:00:00.000Z`,
        publishedLabel: `May ${raw.day}, 2026`,
        excerpt: raw.excerpt,
        type: raw.type,
        readingMinutes: raw.readingMinutes,
        coverImage: null,
        categories: Array.from(new Set(raw.categories)),
        tags: Array.from(new Set(raw.tags)),
      },
      searchText: `${raw.title} ${raw.corpus}`,
    }),
  );

describe("Wave 1 pure-logic invariants (fast-check PBT)", () => {
  describe("1. input-validator: total safety & SSRF CIDR denial", () => {
    it("never throws on arbitrary Unicode / malformed percent sequences and enforces sanitizer bounds", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.string({ maxLength: 320 }),
            fc.constantFrom("foo%ZZ", "%E0%A4%A", "%%%", "\x00\x1f\r\nhello", "a%20b%ZZ"),
          ),
          (raw) => {
            expect(() => isSafeUrl(raw)).not.toThrow();
            expect(() => sanitizeSlug(raw)).not.toThrow();
            expect(() => sanitizeSearchQuery(raw)).not.toThrow();
            expect(() => sanitizeFilterValue(raw)).not.toThrow();

            const slug = sanitizeSlug(raw);
            expect(slug.length).toBeLessThanOrEqual(200);
            expect(/\p{Cc}/u.test(slug)).toBe(false);

            const query = sanitizeSearchQuery(raw);
            expect(query.length).toBeLessThanOrEqual(200);
            expect(/\p{Cc}/u.test(query)).toBe(false);
            expect(sanitizeSearchQuery(query)).toBe(query);

            const filter = sanitizeFilterValue(raw);
            expect(filter.length).toBeLessThanOrEqual(100);
            expect(/\p{Cc}/u.test(filter)).toBe(false);
            expect(sanitizeFilterValue(filter)).toBe(filter);
          },
        ),
        { numRuns: 200 },
      );
    });

    it("rejects every private/loopback/link-local/reserved IPv4 & IPv6 CIDR (zero SSRF leaks)", () => {
      const octet = fc.integer({ min: 0, max: 255 });
      const hex16 = fc.integer({ min: 0, max: 0xffff }).map((n) => n.toString(16));

      const privateIpv4 = fc.oneof(
        fc.tuple(octet, octet, octet).map(([b, c, d]) => `0.${b}.${c}.${d}`),
        fc.tuple(octet, octet, octet).map(([b, c, d]) => `10.${b}.${c}.${d}`),
        fc.tuple(octet, octet, octet).map(([b, c, d]) => `127.${b}.${c}.${d}`),
        fc
          .tuple(fc.integer({ min: 16, max: 31 }), octet, octet)
          .map(([b, c, d]) => `172.${b}.${c}.${d}`),
        fc.tuple(octet, octet).map(([c, d]) => `192.168.${c}.${d}`),
        fc.tuple(octet, octet).map(([c, d]) => `169.254.${c}.${d}`),
        fc
          .tuple(fc.integer({ min: 64, max: 127 }), octet, octet)
          .map(([b, c, d]) => `100.${b}.${c}.${d}`),
        fc
          .tuple(fc.integer({ min: 224, max: 255 }), octet, octet, octet)
          .map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`),
      );

      const privateIpv6 = fc.oneof(
        fc.constant("[::1]"),
        fc.constant("[::]"),
        privateIpv4.map((v4) => `[::ffff:${v4}]`),
        privateIpv4.map((v4) => `[::ffff:0:${v4}]`),
        privateIpv4.map((v4) => `[64:ff9b::${v4}]`),
        fc
          .tuple(fc.integer({ min: 0xfc00, max: 0xfdff }), hex16)
          .map(([h0, h1]) => `[${h0.toString(16)}:${h1}::1]`),
        fc
          .tuple(fc.integer({ min: 0xfe80, max: 0xfebf }), hex16)
          .map(([h0, h1]) => `[${h0.toString(16)}:${h1}::1]`),
        fc
          .tuple(fc.integer({ min: 0xff00, max: 0xffff }), hex16)
          .map(([h0, h1]) => `[${h0.toString(16)}:${h1}::1]`),
        fc.constant("[2002:7f00:1::1]"),
        fc.constant("[2002:0a00:0001::1]"),
      );

      const scheme = fc.constantFrom("http", "https");
      const ssrfUrl = fc.oneof(
        fc.tuple(scheme, privateIpv4).map(([s, ip]) => `${s}://${ip}/secret`),
        fc.tuple(scheme, privateIpv6).map(([s, ip]) => `${s}://${ip}/secret`),
        fc.constantFrom(
          "http://localhost/",
          "https://api.localhost/v1",
          "http://user:pass@example.com/",
          "javascript:alert(1)",
          "data:text/html,<script>1</script>",
          "file:///etc/hosts",
        ),
      );

      fc.assert(
        fc.property(ssrfUrl, (url) => {
          expect(isSafeUrl(url)).toBe(false);
        }),
        { numRuns: 300 },
      );
    });
  });

  describe("2. posts / docs-navigation / post-visibility invariants", () => {
    it("safeDecodeSlug never throws URIError on malformed % sequences and isDirectArticleSlug rejects them", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.string({ maxLength: 100 }),
            fc.constantFrom("foo%ZZ", "%E0%A4%A", "%2", "valid-slug-123", "../etc/passwd", "a/b"),
          ),
          (raw) => {
            let decoded = "";
            expect(() => {
              decoded = safeDecodeSlug(raw);
            }).not.toThrow();
            if (isDirectArticleSlug(decoded)) {
              expect(decoded).not.toContain("%");
              expect(decoded).not.toContain("/");
              expect(decoded).not.toContain("\\");
              expect(decoded).not.toContain("..");
              expect(decoded).toBe(decoded.toLowerCase());
            }
          },
        ),
        { numRuns: 200 },
      );
    });

    it("every visible post belongs to exactly 1 group, neighbors are mutually inverse, and hidden series stay excluded from navigation", () => {
      fc.assert(
        fc.property(fc.array(postArb, { minLength: 1, maxLength: 20 }), (generated) => {
          // Ensure unique canonical slugs + inject one hidden series post
          const seen = new Set<string>();
          const posts: PostSummary[] = [];
          for (const { post } of generated) {
            if (seen.has(post.canonicalSlug) || post.canonicalSlug === hiddenSeriesSlug) continue;
            seen.add(post.canonicalSlug);
            posts.push(post);
          }
          const hiddenPost: PostSummary = {
            canonicalSlug: hiddenSeriesSlug,
            aliases: ["hidden-test-alias"],
            title: "Hidden Guide",
            publishedAt: "2026-05-01T00:00:00.000Z",
            publishedLabel: "May 1, 2026",
            excerpt: "Hidden",
            type: "Guide",
            readingMinutes: 5,
            coverImage: null,
            categories: ["指南"],
            tags: ["隐藏"],
          };
          const allPosts = [...posts, hiddenPost];
          const visible = visiblePostSummaries(allPosts);
          expect(visible.some((p) => p.canonicalSlug === hiddenSeriesSlug)).toBe(false);

          const topics = buildDocsNavigation(visible);
          const groupAssignments = new Map<string, number>();

          for (const topic of topics) {
            for (const group of topic.groups) {
              for (const post of group.posts) {
                groupAssignments.set(
                  post.canonicalSlug,
                  (groupAssignments.get(post.canonicalSlug) ?? 0) + 1,
                );
              }
            }
          }

          // Every visible post appears in exactly 1 group
          for (const post of visible) {
            expect(groupAssignments.get(post.canonicalSlug)).toBe(1);
            const placement = findDocsPlacement(topics, post.canonicalSlug);
            expect(placement).not.toBeNull();
            const neighbors = getDocsNeighbors(placement);
            if (neighbors.next) {
              const nextPlacement = findDocsPlacement(topics, neighbors.next.canonicalSlug);
              expect(getDocsNeighbors(nextPlacement).previous?.canonicalSlug).toBe(
                post.canonicalSlug,
              );
            }
            if (neighbors.previous) {
              const prevPlacement = findDocsPlacement(topics, neighbors.previous.canonicalSlug);
              expect(getDocsNeighbors(prevPlacement).next?.canonicalSlug).toBe(post.canonicalSlug);
            }
          }
        }),
        { numRuns: 100 },
      );
    });
  });

  describe("3. blog-hub filtering monotonicity, sorting idempotence, immutability, and split-corpus equivalence", () => {
    it("satisfies monotonicity, idempotence, immutability, and inline vs split searchCorpus equivalence", () => {
      const sortKeyArb = fc.constantFrom<BlogSortKey>(
        "latest",
        "oldest",
        "reading-time",
        "alphabetical",
      );
      const queryArb = fc.constantFrom(
        "",
        "Vue",
        "circuit breaker",
        "observability",
        "distributed consensus",
        "hypercube shader",
        "nonexistent-term-xyz",
      );

      fc.assert(
        fc.property(
          fc.array(postArb, { minLength: 1, maxLength: 16 }),
          sortKeyArb,
          queryArb,
          fc.constantFrom("", "Tutorial", "Notes", "Guide"),
          fc.constantFrom("", "前端开发", "后端开发"),
          fc.constantFrom("", "Vue", "Go"),
          (entries, sortKey, query, type, category, tag) => {
            const seen = new Set<string>();
            const leanPosts: PostSummary[] = [];
            const inlinePosts: PostSummary[] = [];
            const corpus: Record<string, string> = {};

            for (const { post, searchText } of entries) {
              if (seen.has(post.canonicalSlug)) continue;
              seen.add(post.canonicalSlug);
              leanPosts.push({ ...post });
              inlinePosts.push({ ...post, searchText });
              corpus[post.canonicalSlug] = searchText;
            }

            const originalOrder = leanPosts.map((p) => p.canonicalSlug);
            const sortedOnce = sortBlogPosts(leanPosts, sortKey);
            const sortedTwice = sortBlogPosts(sortedOnce, sortKey);

            // Input immutability
            expect(leanPosts.map((p) => p.canonicalSlug)).toEqual(originalOrder);
            // Sort idempotence
            expect(sortedTwice.map((p) => p.canonicalSlug)).toEqual(
              sortedOnce.map((p) => p.canonicalSlug),
            );

            // Filter monotonicity: narrowing constraints can never produce more results
            const broad = filterBlogPosts(sortedOnce, { query }, corpus);
            const narrow = filterBlogPosts(
              sortedOnce,
              { query, type, category, tag },
              corpus,
            );
            expect(narrow.length).toBeLessThanOrEqual(broad.length);
            const broadSlugs = new Set(broad.map((p) => p.canonicalSlug));
            expect(narrow.every((p) => broadSlugs.has(p.canonicalSlug))).toBe(true);

            // Split post-search.json corpus produces exact same results as legacy inline searchText
            const inlineSorted = sortBlogPosts(inlinePosts, sortKey);
            const inlineFiltered = filterBlogPosts(inlineSorted, {
              query,
              type,
              category,
              tag,
            });
            expect(narrow.map((p) => p.canonicalSlug)).toEqual(
              inlineFiltered.map((p) => p.canonicalSlug),
            );

            if (needsFullTextSearch(query)) {
              expect(query.trim().length >= 8 || query.trim().includes(" ")).toBe(true);
            }
          },
        ),
        { numRuns: 150 },
      );
    });
  });

  describe("4. content-url-normalizer root short-circuit & plain-text generic safety", () => {
    it("returns the exact original reference on '/' base path and never corrupts angle-bracket generics on non-root base paths", () => {
      const genericTextArb = fc.constantFrom(
        "C++ vector<int> 与 std::map<string, int>",
        "TypeScript Array<T> 和 Promise<Result<T>>",
        "对比 a < b && c > d 表达式",
        "Rust Option<Box<dyn Trait>>",
      );
      const nonRootBaseArb = fc.constantFrom("/blog/", "/newBlog/", "docs", "/sub/path/");

      fc.assert(
        fc.property(
          genericTextArb,
          genericTextArb,
          nonRootBaseArb,
          (title, excerpt, nonRootBase) => {
            const payload = {
              canonicalSlug: "generic-test",
              title,
              excerpt,
              coverImage: "/asset/cover.webp",
              html: '<p>See <a href="/friend">friends</a><img src="/remote-assets/a.webp"></p>',
            };

            // Root "/" short-circuit: exact reference identity, zero deep clone / DOMParser
            const rootResult = normalizeContentPayload(payload, "/");
            expect(rootResult).toBe(payload);
            expect(rootResult.title).toBe(title);
            expect(rootResult.excerpt).toBe(excerpt);

            // Non-root base: rewrites coverImage + html attributes, NEVER mutates plain-text generics
            const prefixed = normalizeContentPayload(payload, nonRootBase);
            expect(prefixed.title).toBe(title);
            expect(prefixed.excerpt).toBe(excerpt);
            expect(prefixed.coverImage).not.toBe("/asset/cover.webp");
            expect(prefixed.html).toContain("/friend");
            expect(prefixed.html).not.toContain('src="/remote-assets/a.webp"');
          },
        ),
        { numRuns: 120 },
      );
    });
  });

  describe("5. author-route, works-orbit-cards, and capsule spawn pure layout invariants", () => {
    it("getAuthorRoutePath never produces NaN or out-of-range routes", () => {
      fc.assert(
        fc.property(
          fc.oneof(
            fc.double({ noNaN: false, noDefaultInfinity: false }),
            fc.integer({ min: -100, max: 100 }),
          ),
          fc.constantFrom("/author", "/author/2", "/3", "/works", "/"),
          (page, currentPath) => {
            const route = getAuthorRoutePath(page, currentPath);
            expect(route).not.toContain("NaN");
            expect(route).not.toContain("Infinity");
            expect(isAuthorRoutePath(route)).toBe(true);
            const num = resolveAuthorPage(route.split("/").pop());
            expect(num).toBeGreaterThanOrEqual(1);
            expect(num).toBeLessThanOrEqual(AUTHOR_SCREEN_COUNT);
          },
        ),
        { numRuns: 200 },
      );
    });

    it("computeCardHoverTilt never returns NaN even with zero/negative/NaN projected half-extents", () => {
      const anyNum = fc.double({ noNaN: false, noDefaultInfinity: false });
      const maxTilt = THREE.MathUtils.degToRad(6.5);
      fc.assert(
        fc.property(
          fc.record({ x: anyNum, y: anyNum }),
          fc.record({ x: anyNum, y: anyNum, halfWidth: anyNum, halfHeight: anyNum }),
          (pointer, hit) => {
            const tilt = computeCardHoverTilt(pointer, hit, maxTilt);
            expect(Number.isFinite(tilt.x)).toBe(true);
            expect(Number.isFinite(tilt.y)).toBe(true);
            expect(Math.abs(tilt.x)).toBeLessThanOrEqual(maxTilt + 1e-9);
            expect(Math.abs(tilt.y)).toBeLessThanOrEqual(maxTilt + 1e-9);
            if (hit.halfWidth <= 0 || hit.halfHeight <= 0) {
              expect(tilt).toEqual({ x: 0, y: 0 });
            }
          },
        ),
        { numRuns: 250 },
      );
    });

    it("resolveWorksCaseGridLayout & getWorksCaseGridSlot produce finite, in-bounds, non-overlapping slots", () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 12 }),
          fc.integer({ min: 320, max: 2560 }),
          fc.integer({ min: 480, max: 1600 }),
          (count, width, height) => {
            const viewport = { width, height };
            const layout = resolveWorksCaseGridLayout(count, viewport);
            expect(Number.isFinite(layout.cardWidth)).toBe(true);
            expect(Number.isFinite(layout.cardHeight)).toBe(true);
            expect(layout.cardWidth).toBeGreaterThan(0);
            expect(layout.cardHeight).toBeGreaterThan(0);

            const slots = Array.from({ length: count }, (_, i) =>
              getWorksCaseGridSlot(i, count, viewport),
            );
            for (let i = 0; i < slots.length; i++) {
              const a = slots[i]!;
              expect(Number.isFinite(a.x)).toBe(true);
              expect(Number.isFinite(a.y)).toBe(true);
              expect(a.x - a.width / 2).toBeGreaterThanOrEqual(-1e-6);
              expect(a.x + a.width / 2).toBeLessThanOrEqual(width + 1e-6);

              for (let j = i + 1; j < slots.length; j++) {
                const b = slots[j]!;
                const overlapX = Math.abs(a.x - b.x) < (a.width + b.width) * 0.5 - 1e-3;
                const overlapY = Math.abs(a.y - b.y) < (a.height + b.height) * 0.5 - 1e-3;
                expect(overlapX && overlapY).toBe(false);
              }
            }
          },
        ),
        { numRuns: 150 },
      );
    });

    it("constrainOrbitToViewport always outputs finite coordinates", () => {
      fc.assert(
        fc.property(
          fc.double({ min: -15, max: 15, noNaN: true }),
          fc.double({ min: -10, max: 10, noNaN: true }),
          fc.double({ min: -5, max: 5, noNaN: true }),
          fc.integer({ min: 320, max: 2560 }),
          fc.integer({ min: 480, max: 1600 }),
          (x, y, z, width, height) => {
            const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 200);
            camera.position.set(0, 0, 14);
            camera.lookAt(0, 0, 0);
            camera.updateMatrixWorld(true);
            camera.updateProjectionMatrix();
            const pos = new THREE.Vector3(x, y, z);
            constrainOrbitToViewport(camera, pos, 0.8, 0.05, { width, height });
            expect(Number.isFinite(pos.x)).toBe(true);
            expect(Number.isFinite(pos.y)).toBe(true);
            expect(Number.isFinite(pos.z)).toBe(true);
          },
        ),
        { numRuns: 120 },
      );
    });

    it("computeCapsuleSpawnX keeps capsules strictly inside container walls even when capsuleWidth > usableWidth", () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 160, max: 1920 }),
          fc.integer({ min: 40, max: 420 }),
          fc.boolean(),
          fc.double({ min: 0, max: 1, noNaN: true }),
          (containerWidth, capsuleWidth, initiallyStatic, randomValue) => {
            const gutter = Math.min(40, containerWidth * 0.06);
            const usableWidth = Math.max(1, containerWidth - gutter * 2);
            const x = computeCapsuleSpawnX({
              containerWidth,
              gutter,
              usableWidth,
              capsuleWidth,
              initiallyStatic,
              randomValue,
            });
            expect(Number.isFinite(x)).toBe(true);
            if (capsuleWidth < containerWidth) {
              expect(x - capsuleWidth / 2).toBeGreaterThanOrEqual(-1e-6);
              expect(x + capsuleWidth / 2).toBeLessThanOrEqual(containerWidth + 1e-6);
            } else {
              expect(x).toBeCloseTo(containerWidth / 2, 6);
            }
          },
        ),
        { numRuns: 200 },
      );
    });
  });
});
