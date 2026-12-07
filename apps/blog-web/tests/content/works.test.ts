import { describe, expect, it } from "vitest";

import { getWorkDetail, getWorkProjects } from "@/content/works";

describe("works content", () => {
  it("includes FileTomb (formerly Obituary) with accurate metadata", () => {
    expect(getWorkProjects()).toContainEqual({
      slug: "filetomb",
      name: "FileTomb（文件墓碑）",
      description:
        "面向普通用户与 AI Coding Agent 的安全回收站与文件保质期守卫，让误删可恢复、临时文件自动到期清理。",
      kind: "Tool",
      avatarUrl: "/site-icons/filetomb.svg",
      liveUrl: "https://filetomb.woodfish.site/",
      githubUrl: "https://github.com/woodfishhhh/obituary",
    });
    expect(getWorkDetail("filetomb")?.keywords).toContain("obituary");
    expect(getWorkProjects().find((w) => w.slug === "blog")?.githubUrl).toBe(
      "https://github.com/woodfishhhh/MuYuNest",
    );
    expect(getWorkProjects().some((w) => w.slug === "woodfish-theme")).toBe(true);
    expect(getWorkDetail("woodfish-theme")?.keywords).toContain("oklch");
  });

  it("includes the MuYu image bed project", () => {
    expect(getWorkProjects()).toContainEqual({
      slug: "image-bed",
      name: "木鱼图库",
      description: "自托管图片管理与上传后台，为博客写作流提供图床、CDN 和 Typora 上传链路。",
      kind: "Image Bed",
      avatarUrl: "/site-icons/image-bed.svg",
      liveUrl: "https://img.woodfish.site/admin/",
      githubUrl: "https://github.com/woodfishhhh/MuYuNest",
    });
  });

  it("includes the JUFE Offer community project", () => {
    expect(getWorkProjects()).toContainEqual({
      slug: "jufe-offer",
      name: "江财OFFER",
      description: "由江西财经大学学生共同维护的资源导航，汇总实习校招、编程学习、竞赛活动与校内常用入口。",
      kind: "Community",
      avatarUrl: "/site-icons/jufe-offer.webp",
      liveUrl: "https://jufe.woodfish.site/",
      githubUrl: "https://github.com/woodfishhhh/jufe-offer",
    });
  });
});
