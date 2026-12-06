import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";

import ReadingOverlay from "@/components/home/ReadingOverlay.vue";
import { loadPostArticle } from "@/content/posts";
import { useSiteStore } from "@/stores/site";
import type { PostArticle } from "@/types/content";

vi.mock("@/content/posts", () => ({
  loadPostArticle: vi.fn(),
}));

const loadPostArticleMock = vi.mocked(loadPostArticle);

const ArticleContentStub = defineComponent({
  name: "ArticleContent",
  props: {
    article: {
      type: Object,
      required: true,
    },
  },
  template: `<article data-testid="article-content-stub">{{ article.canonicalSlug }}</article>`,
});

function makeArticle(slug: string): PostArticle {
  return {
    canonicalSlug: slug,
    aliases: [],
    title: `Title ${slug}`,
    excerpt: "",
    publishedAt: "2026-01-01",
    updatedAt: "2026-01-01",
    readingMinutes: 1,
    contentType: "notes",
    categories: [],
    tags: [],
    toc: [],
    html: "<p>hello</p>",
    plainText: "hello",
  };
}

describe("ReadingOverlay", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    loadPostArticleMock.mockReset();
  });

  function mountOverlay() {
    return mount(ReadingOverlay, {
      attachTo: document.body,
      global: {
        stubs: {
          ArticleContent: ArticleContentStub,
        },
      },
    });
  }

  it("ignores stale article resolutions when the active slug changes", async () => {
    let resolveFirst!: (article: PostArticle | null) => void;
    let resolveSecond!: (article: PostArticle | null) => void;
    loadPostArticleMock
      .mockReturnValueOnce(new Promise((resolve) => { resolveFirst = resolve; }))
      .mockReturnValueOnce(new Promise((resolve) => { resolveSecond = resolve; }));

    const store = useSiteStore();
    const wrapper = mountOverlay();

    store.enterReading("first-post");
    await flushPromises();
    store.enterReading("second-post");
    await flushPromises();

    resolveSecond(makeArticle("second-post"));
    await flushPromises();
    expect(wrapper.get("[data-testid='article-content-stub']").text()).toBe("second-post");

    resolveFirst(makeArticle("first-post"));
    await flushPromises();
    expect(wrapper.get("[data-testid='article-content-stub']").text()).toBe("second-post");
    wrapper.unmount();
  });

  it("recovers from fetch errors with retry and restores focus on close", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    loadPostArticleMock
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(makeArticle("recovered-post"));

    const store = useSiteStore();
    const wrapper = mountOverlay();

    store.enterReading("recovered-post");
    await flushPromises();

    const dialog = wrapper.get("[data-reading-overlay]");
    expect(dialog.attributes("role")).toBe("dialog");
    expect(dialog.attributes("aria-modal")).toBe("true");
    expect(wrapper.find("[role='alert']").exists()).toBe(true);
    expect(document.activeElement).toBe(wrapper.get("button[aria-label='关闭阅读浮层']").element);

    await wrapper.get("[role='alert'] button").trigger("click");
    await flushPromises();
    expect(wrapper.get("[data-testid='article-content-stub']").text()).toBe("recovered-post");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();
    expect(wrapper.find("[data-reading-overlay]").exists()).toBe(false);
    expect(document.activeElement).toBe(trigger);

    trigger.remove();
    wrapper.unmount();
  });
});
