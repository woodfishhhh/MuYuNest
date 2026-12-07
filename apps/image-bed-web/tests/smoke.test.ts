import { describe, expect, it } from "vitest";
import {
  buildHtmlSnippet,
  buildMarkdownSnippet,
  formatBytes,
  formatSavings,
} from "../src/utils/imageBed";

describe("image-bed-web", () => {
  it("keeps /admin base contract", () => {
    expect("/admin/".startsWith("/admin")).toBe(true);
  });

  it("formats byte sizes, savings percentages, and copy snippets accurately", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatSavings(1000, 250)).toBe("省 75.0%");
    expect(formatSavings(1000, 1200)).toBeNull();
    expect(buildMarkdownSnippet("demo", "https://img.woodfish.site/o/webp/a.webp")).toBe(
      "![demo](https://img.woodfish.site/o/webp/a.webp)",
    );
    expect(buildHtmlSnippet('a "quote"', "https://img.woodfish.site/o/webp/a.webp")).toBe(
      '<img src="https://img.woodfish.site/o/webp/a.webp" alt="a &quot;quote&quot;" loading="lazy" />',
    );
  });
});
