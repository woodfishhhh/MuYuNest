import { describe, expect, it } from "vitest";
import {
  buildSiteExchangeSnippet,
  computeOrbitalNodes,
  extractDomain,
  filterFriendItems,
  getAvatarInitials,
  getSafeFriendHref,
  normalizeFriendItems,
  ORBITAL_VIEWBOX,
  parseVariantQuery,
} from "@/components/playground/friend/friend-playground-model";
import type { FriendLinkData } from "@/types/content";

const SAMPLE_LINKS: FriendLinkData[] = [
  {
    name: "Mohao",
    link: "https://blog.mohao.me/",
    avatar: "/remote-assets/a.ico",
    descr: "钟明皓大神",
    className: "友情链接",
  },
  {
    name: "OfflineSite",
    link: "https://offline.example.org/",
    avatar: "/remote-assets/b.png",
    descr: "失联测试",
    className: "友情链接",
    offline: true,
  },
  {
    name: "Malicious",
    link: "javascript:alert(1)",
    descr: "不安全链接测试",
    className: "友情链接",
  },
  {
    name: "LocalOnly",
    link: "http://127.0.0.1:8080/admin",
    descr: "内网链接测试",
    className: "友情链接",
  },
];

describe("friend-playground-model", () => {
  it("parses variant query parameters safely with fallback to 1", () => {
    expect(parseVariantQuery("1")).toBe(1);
    expect(parseVariantQuery("02")).toBe(2);
    expect(parseVariantQuery("3")).toBe(3);
    expect(parseVariantQuery(["4", "2"])).toBe(4);
    expect(parseVariantQuery("99")).toBe(1);
    expect(parseVariantQuery(undefined)).toBe(1);
  });

  it("validates outbound friend URLs and rejects unsafe protocols or private hosts", () => {
    expect(getSafeFriendHref("https://blog.mohao.me/")).toBe("https://blog.mohao.me/");
    expect(getSafeFriendHref("javascript:alert(1)")).toBeNull();
    expect(getSafeFriendHref("http://127.0.0.1:8080/admin")).toBeNull();
    expect(getSafeFriendHref("data:text/html,hi")).toBeNull();
  });

  it("extracts clean domains and monogram initials", () => {
    expect(extractDomain("https://www.dearheaven.cn/about")).toBe("dearheaven.cn");
    expect(extractDomain("https://blog.mohao.me/")).toBe("blog.mohao.me");
    expect(getAvatarInitials("woodfish")).toBe("WO");
    expect(getAvatarInitials("糖糖毬")).toBe("糖糖");
  });

  it("orders online links before offline links and filters by query and status", () => {
    const items = normalizeFriendItems(SAMPLE_LINKS);
    expect(items[0]?.name).toBe("Mohao");
    expect(items[items.length - 1]?.offline).toBe(true);
    expect(items.find((item) => item.name === "Malicious")?.safeHref).toBeNull();
    expect(items.find((item) => item.name === "LocalOnly")?.safeHref).toBeNull();

    expect(filterFriendItems(items, "mohao")).toHaveLength(1);
    expect(filterFriendItems(items, "", "offline")).toHaveLength(1);
    expect(filterFriendItems(items, "", "online")).toHaveLength(3);
  });

  it("computes non-overlapping orbital coordinates within viewBox bounds for 25 friends", () => {
    const synthetic: FriendLinkData[] = Array.from({ length: 25 }, (_, i) => ({
      name: `Site ${i + 1}`,
      link: `https://site${i + 1}.example.com/`,
      descr: `Description ${i + 1}`,
      className: "友情链接",
      offline: i >= 19,
    }));
    const items = normalizeFriendItems(synthetic);
    const nodes = computeOrbitalNodes(items);

    expect(nodes).toHaveLength(25);
    for (const node of nodes) {
      expect(node.x).toBeGreaterThan(20);
      expect(node.x).toBeLessThan(ORBITAL_VIEWBOX.width - 20);
      expect(node.y).toBeGreaterThan(20);
      expect(node.y).toBeLessThan(ORBITAL_VIEWBOX.height - 20);
    }

    // Verify generous minimum separation between every pair of orbital nodes
    let minDist = Infinity;
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const dx = nodes[i]!.x - nodes[j]!.x;
        const dy = nodes[i]!.y - nodes[j]!.y;
        minDist = Math.min(minDist, Math.hypot(dx, dy));
      }
    }
    expect(minDist).toBeGreaterThan(70);
  });

  it("formats site exchange snippets cleanly in YAML and JSON", () => {
    expect(buildSiteExchangeSnippet("yaml")).toContain("name: woodfish");
    const parsed = JSON.parse(buildSiteExchangeSnippet("json")) as Record<string, string>;
    expect(parsed.link).toBe("https://blog.woodfish.site/");
  });
});
