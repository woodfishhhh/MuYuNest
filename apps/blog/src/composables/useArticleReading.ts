import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from "vue";

import type { TocItem } from "@/types/content";

interface UseArticleReadingOptions {
  contentRoot: Ref<HTMLElement | null>;
  scrollContainer: Ref<HTMLElement | null | undefined>;
  tocItems: Ref<TocItem[]>;
}

const HEADING_SCROLL_OFFSET = 104;
const ACTIVE_HEADING_TOLERANCE = 6;
const MIN_PROGRAMMATIC_SCROLL_LOCK_MS = 120;
const PROGRAMMATIC_SCROLL_TIMEOUT_MS = 1800;
const SCROLL_SETTLE_THRESHOLD_PX = 3;

const getNow = () => (typeof performance === "undefined" ? Date.now() : performance.now());

export function useArticleReading(options: UseArticleReadingOptions) {
  const readProgress = shallowRef(0);
  const activeId = shallowRef("");

  let observer: IntersectionObserver | null = null;
  let boundContainer: HTMLElement | null = null;
  let pendingJump: { id: string; startedAt: number; top: number | null } | null = null;
  let pendingJumpTimer: ReturnType<typeof setTimeout> | null = null;
  let appliedHash = "";
  let initialFrame = 0;
  let scrollFrame: number | null = null;
  let headingCache: {
    contentRoot: HTMLElement | null;
    headings: HTMLElement[];
    tocItems: TocItem[];
    validIds: Set<string>;
  } | null = null;

  function clearJumpTimer() {
    if (!pendingJumpTimer) return;
    clearTimeout(pendingJumpTimer);
    pendingJumpTimer = null;
  }

  function finishPendingJump() {
    if (!pendingJump) return;
    activeId.value = pendingJump.id;
    pendingJump = null;
    clearJumpTimer();
  }

  function startPendingJump(id: string, top: number | null) {
    pendingJump = { id, startedAt: getNow(), top };
    clearJumpTimer();
    pendingJumpTimer = setTimeout(finishPendingJump, PROGRAMMATIC_SCROLL_TIMEOUT_MS);
  }

  function getObservedHeadings() {
    const contentRoot = options.contentRoot.value;
    const tocItems = options.tocItems.value;
    const fallbackId = tocItems[0]?.id ?? "";

    if (
      !headingCache ||
      headingCache.contentRoot !== contentRoot ||
      headingCache.tocItems !== tocItems ||
      !headingCache.headings[0]?.isConnected
    ) {
      const validIds = new Set(tocItems.map((item) => item.id));
      const headings =
        contentRoot && tocItems.length > 0
          ? Array.from(contentRoot.querySelectorAll<HTMLElement>("h2[id], h3[id], h4[id]")).filter(
              (el) => validIds.has(el.id),
            )
          : [];
      headingCache = { contentRoot, headings, tocItems, validIds };
    }
    return { fallbackId, headings: headingCache.headings, validIds: headingCache.validIds };
  }

  function keepActiveIdIfValid(fallbackId: string, validIds: Set<string>) {
    if (!pendingJump && !validIds.has(activeId.value)) activeId.value = fallbackId;
  }

  function updateActiveHeadingFromLayout() {
    if (pendingJump) return;
    const { fallbackId, headings, validIds } = getObservedHeadings();
    if (headings.length === 0) {
      keepActiveIdIfValid(fallbackId, validIds);
      return;
    }

    const activationTop =
      (options.scrollContainer.value?.getBoundingClientRect().top ?? 0) +
      HEADING_SCROLL_OFFSET +
      ACTIVE_HEADING_TOLERANCE;
    let current = headings[0]!;
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= activationTop) current = heading;
    }
    activeId.value = current.id;
  }

  function updateReadProgress() {
    const container = options.scrollContainer.value;
    if (!container) {
      readProgress.value = 0;
      return;
    }
    const maxScroll = container.scrollHeight - container.clientHeight;
    readProgress.value = maxScroll > 0 ? (container.scrollTop / maxScroll) * 100 : 0;

    if (
      pendingJump &&
      pendingJump.top !== null &&
      getNow() - pendingJump.startedAt >= MIN_PROGRAMMATIC_SCROLL_LOCK_MS &&
      Math.abs(container.scrollTop - pendingJump.top) <= SCROLL_SETTLE_THRESHOLD_PX
    ) {
      finishPendingJump();
    }
    updateActiveHeadingFromLayout();
  }

  function cancelScheduledScrollUpdate() {
    if (scrollFrame !== null) {
      cancelAnimationFrame(scrollFrame);
      scrollFrame = null;
    }
  }

  function scheduleReadProgressUpdate() {
    if (scrollFrame !== null) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = null;
      updateReadProgress();
    });
  }

  function setupHeadingObserver() {
    observer?.disconnect();
    observer = null;

    const { fallbackId, headings, validIds } = getObservedHeadings();
    if (
      !options.contentRoot.value ||
      options.tocItems.value.length === 0 ||
      typeof IntersectionObserver === "undefined"
    ) {
      keepActiveIdIfValid(fallbackId, validIds);
      return;
    }

    if (headings.length === 0) keepActiveIdIfValid(fallbackId, validIds);
    else updateActiveHeadingFromLayout();

    observer = new IntersectionObserver(
      (entries) => {
        if (!pendingJump && entries.some((entry) => entry.target instanceof HTMLElement)) {
          updateActiveHeadingFromLayout();
        }
      },
      {
        root: options.scrollContainer.value ?? null,
        rootMargin: `-${HEADING_SCROLL_OFFSET}px 0px -68% 0px`,
        threshold: [0.15, 0.45, 0.8],
      },
    );
    headings.forEach((heading) => observer?.observe(heading));
  }

  function jumpToHeading(id: string, updateHash = true) {
    const target = document.getElementById(id);
    if (!target) return;
    if (updateHash && typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.hash = id;
      window.history.replaceState(window.history.state, "", url);
    }

    activeId.value = id;
    const behavior =
      !updateHash || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
        ? "auto"
        : "smooth";
    const container = options.scrollContainer.value;
    if (!container) {
      startPendingJump(id, null);
      target.scrollIntoView({ behavior, block: "start" });
      return;
    }

    const nextTop = Math.max(
      0,
      target.getBoundingClientRect().top -
        container.getBoundingClientRect().top +
        container.scrollTop -
        HEADING_SCROLL_OFFSET,
    );
    startPendingJump(id, nextTop);
    container.scrollTo({ top: nextTop, behavior });
  }

  function restoreHash(): boolean {
    let id = "";
    try {
      id = decodeURIComponent(window.location.hash.slice(1));
    } catch {
      return true;
    }
    if (!id || !options.tocItems.value.some((item) => item.id === id)) return true;
    const root = options.contentRoot.value;
    const target = document.getElementById(id);
    if (
      !root?.isConnected ||
      !target ||
      !root.contains(target) ||
      !target.getClientRects().length ||
      !options.scrollContainer.value?.isConnected
    ) {
      return false;
    }
    jumpToHeading(id, false);
    appliedHash = id;
    return true;
  }

  async function refresh() {
    await nextTick();
    headingCache = null;
    setupHeadingObserver();
    updateReadProgress();
    if (!appliedHash && typeof window !== "undefined" && options.contentRoot.value) restoreHash();
  }

  if (typeof window !== "undefined") {
    window.addEventListener("hashchange", restoreHash);
    window.addEventListener("popstate", restoreHash);
  }

  onMounted(() => {
    let attempts = 0;
    const settle = () => {
      const root = options.contentRoot.value;
      const container = options.scrollContainer.value;
      if (
        root?.isConnected &&
        root.getClientRects().length &&
        (!container || container.isConnected)
      ) {
        setupHeadingObserver();
        updateReadProgress();
        if (restoreHash()) return;
      }
      if (attempts++ < 120) initialFrame = requestAnimationFrame(settle);
    };
    initialFrame = requestAnimationFrame(settle);
  });

  watch(
    () => options.scrollContainer.value,
    (container) => {
      if (boundContainer !== container) {
        cancelScheduledScrollUpdate();
        boundContainer?.removeEventListener("scroll", scheduleReadProgressUpdate);
        boundContainer = container ?? null;
        boundContainer?.addEventListener("scroll", scheduleReadProgressUpdate, { passive: true });
        updateReadProgress();
      }
      void refresh();
    },
    { immediate: true },
  );

  watch(
    () => options.tocItems.value.map((item) => item.id).join("|"),
    () => {
      keepActiveIdIfValid(
        options.tocItems.value[0]?.id ?? "",
        new Set(options.tocItems.value.map((item) => item.id)),
      );
      void refresh();
    },
    { flush: "post", immediate: true },
  );

  watch(
    () => options.contentRoot.value,
    () => void refresh(),
    { flush: "post", immediate: true },
  );

  onBeforeUnmount(() => {
    cancelAnimationFrame(initialFrame);
    cancelScheduledScrollUpdate();
    window.removeEventListener("hashchange", restoreHash);
    window.removeEventListener("popstate", restoreHash);
    boundContainer?.removeEventListener("scroll", scheduleReadProgressUpdate);
    clearJumpTimer();
    observer?.disconnect();
    observer = null;
  });

  return { activeId, jumpToHeading, readProgress };
}
