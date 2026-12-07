import { describe, expect, it } from "vite-plus/test";

import {
  getWorksCaseGridSlot,
  resolveWorksCaseGridLayout,
  wrapWorksDescriptionLines,
} from "@/components/scene/works-orbit-cards";
import { normalizeContentPayload } from "@/content/content-url-normalizer";
import { getWorkDetail, getWorkProjects } from "@/content/works";
import { getAuthorRoutePath, isAuthorRoutePath } from "@/utils/author-route";
import { validateFriendLinkInput } from "@/utils/friend-link-issue";
import { isSafeUrl } from "@/utils/input-validator";

import { arb, forAll } from "../../../blog/tests/properties/pbt";

describe("blog-web shared source property-based invariants", () => {
  it("preserves Works Case grid containment, non-overlap, and description wrapping invariants", () => {
    forAll(
      arb.record({
        count: arb.integer(1, 16),
        width: arb.integer(1024, 2560),
        height: arb.integer(600, 1440),
      }),
      ({ count, width, height }) => {
        const layout = resolveWorksCaseGridLayout(count, { width, height });
        expect(layout.columns * layout.rows).toBeGreaterThanOrEqual(count);
        for (let i = 0; i < count; i++) {
          const slot = getWorksCaseGridSlot(i, count, { width, height });
          expect(slot.x - slot.width / 2).toBeGreaterThanOrEqual(23.99);
          expect(slot.x + slot.width / 2).toBeLessThanOrEqual(width - 23.99);
          expect(slot.y - slot.height / 2).toBeGreaterThanOrEqual(103.99);
          expect(slot.y + slot.height / 2).toBeLessThanOrEqual(height - 31.99);
        }
      },
      { runs: 80 },
    );

    const exact = wrapWorksDescriptionLines("FileTomb 安全回收站", 456, (s) => s.length * 24, 2);
    expect(exact.truncated).toBe(false);
    expect(exact.lines.join("")).toBe("FileTomb 安全回收站");
  });

  it("preserves FileTomb catalog, SSRF guard, whitespace validation, and NaN-safe author routing", () => {
    expect(getWorkProjects().some((w) => w.slug === "filetomb")).toBe(true);
    expect(getWorkDetail("filetomb")?.keywords).toContain("obituary");

    forAll(
      arb.oneOf(
        "http://[::1]/",
        "http://[::ffff:0:127.0.0.1]/",
        "http://[::127.0.0.1]/",
        "http://[64:ff9b::10.0.0.1]/",
        "https://trusted.com@evil.com/",
        "http://172.24.0.1/",
        "http://169.254.169.254/",
        "http://localhost./",
      ),
      (url) => expect(isSafeUrl(url)).toBe(false),
      { runs: 24 },
    );

    for (const safe of ["https://fdroid.org/", "https://fc2.com/", "https://feathersjs.com/"]) {
      expect(isSafeUrl(safe)).toBe(true);
    }

    for (const base of ["\\/", "\\evil.com", "//", "///blog///"]) {
      const normalized = normalizeContentPayload("/favicon.png", base);
      expect(normalizeContentPayload(normalized, base)).toBe(normalized);
      expect(normalized.startsWith("//")).toBe(false);
      expect(normalized.includes("\\")).toBe(false);
    }

    expect(
      validateFriendLinkInput({
        siteName: "WoodFish",
        siteUrl: "https://blog.woodfish.site/",
        friendPageUrl: "https://blog.woodfish.site/friend",
        avatarUrl: "   ",
        description: "desc",
        contact: "@woodfish",
        reciprocalLinkConfirmed: true,
      }).isValid,
    ).toBe(true);

    expect(isAuthorRoutePath(getAuthorRoutePath(Number.NaN))).toBe(true);
  });
});
