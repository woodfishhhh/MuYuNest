<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  useTemplateRef,
  watch,
} from "vue";

import HomeModeToggle from "@/components/home/HomeModeToggle.vue";
import ReadingOverlay from "@/components/home/ReadingOverlay.vue";
import SlideController from "@/components/home/SlideController.vue";
import VisitorCountBadge from "@/components/home/VisitorCountBadge.vue";
import { useHomePanels } from "@/composables/useHomePanels";
import { useTheme } from "@/composables/useTheme";
import { useVisitorCount } from "@/composables/useVisitorCount";
import { useSiteStore, type SiteMode } from "@/stores/site";

const AuthorPanel = defineAsyncComponent(() => import("@/components/home/AuthorPanel.vue"));
const FriendPanel = defineAsyncComponent(() => import("@/components/home/FriendPanel.vue"));
const PostPanel = defineAsyncComponent(() => import("@/components/home/PostPanel.vue"));
const WorksPanel = defineAsyncComponent(() => import("@/components/home/WorksPanel.vue"));

type CachedPanelMode = Exclude<SiteMode, "home" | "reading">;

const siteStore = useSiteStore();
const { theme } = useTheme();
const currentMode = computed(() => siteStore.mode);
const cachedPanelModes = reactive(new Set<CachedPanelMode>());
const blogScrollContainerRef = useTemplateRef<HTMLElement>("blogScrollContainer");
const {
  posts,
  author,
  friendLinks,
  works,
  isPostsLoading,
  postsLoadFailed,
  retryPosts,
  isAuthorLoading,
  isFriendLinksLoading,
} = useHomePanels(currentMode);

const homeHint = computed(() => siteStore.mode === "home" && !siteStore.isFocusing);
const focusHintTarget = computed(() => (theme.value === "day" ? "莫比乌斯带" : "超立方体"));
const {
  total: visitorCountTotal,
  isLoading: visitorCountLoading,
  hasError: visitorCountError,
  hydrate: hydrateVisitorCount,
} = useVisitorCount();

const MAX_SCROLL_RESTORE_FRAMES = 120;
let pendingBlogScrollTop: number | null = null;
let scrollRestoreFrame: number | null = null;
let scrollRestoreFrames = 0;

function clearScrollRestore() {
  if (scrollRestoreFrame !== null) cancelAnimationFrame(scrollRestoreFrame);
  scrollRestoreFrame = null;
  scrollRestoreFrames = 0;
  pendingBlogScrollTop = null;
}

function finishScrollRestore(container: HTMLElement, target: number) {
  const maxTop = Math.max(0, container.scrollHeight - container.clientHeight);
  if (target > maxTop + 1 || Math.abs(container.scrollTop - Math.min(target, maxTop)) > 1)
    return false;
  clearScrollRestore();
  siteStore.setBlogScrollTop(container.scrollTop);
  return true;
}

function attemptScrollRestore(target: number) {
  if (pendingBlogScrollTop !== target || currentMode.value !== "blog") return;
  const container = blogScrollContainerRef.value;
  if (container) {
    container.scrollTo({ top: target, behavior: "auto" });
    if (finishScrollRestore(container, target)) return;
  }
  if (scrollRestoreFrame === null && scrollRestoreFrames < MAX_SCROLL_RESTORE_FRAMES) {
    scrollRestoreFrame = requestAnimationFrame(() => {
      scrollRestoreFrame = null;
      scrollRestoreFrames += 1;
      attemptScrollRestore(target);
    });
  }
}

async function replayScrollRestore() {
  const target = pendingBlogScrollTop;
  if (target === null || currentMode.value !== "blog") return;
  await nextTick();
  attemptScrollRestore(target);
}

function saveBlogScrollPosition() {
  const container = blogScrollContainerRef.value;
  if (container && pendingBlogScrollTop === null) siteStore.setBlogScrollTop(container.scrollTop);
}

function cancelScrollRestore() {
  clearScrollRestore();
  saveBlogScrollPosition();
}

function handleBlogScroll(event: Event) {
  const container = event.currentTarget as HTMLElement;
  if (pendingBlogScrollTop !== null) {
    finishScrollRestore(container, pendingBlogScrollTop);
    return;
  }
  siteStore.setBlogScrollTop(container.scrollTop);
}

watch(
  currentMode,
  async (nextMode, previousMode) => {
    if (nextMode !== "home" && nextMode !== "reading") cachedPanelModes.add(nextMode);
    if (previousMode === "blog") saveBlogScrollPosition();
    clearScrollRestore();
    if (nextMode === "blog") {
      pendingBlogScrollTop = siteStore.blogScrollTop > 0 ? siteStore.blogScrollTop : null;
      await replayScrollRestore();
    }
  },
  { immediate: true },
);

watch(
  [() => posts.value.length, () => isPostsLoading.value],
  () => {
    if (currentMode.value === "blog" && pendingBlogScrollTop !== null) void replayScrollRestore();
  },
  { flush: "post" },
);

onMounted(() => void hydrateVisitorCount());
onBeforeUnmount(() => {
  saveBlogScrollPosition();
  clearScrollRestore();
});
</script>

<template>
  <main data-home-stage class="relative h-dvh overflow-hidden text-[var(--stage-fg)]">
    <HomeModeToggle
      v-if="homeHint"
      :model-value="siteStore.homeExperience"
      @update:model-value="siteStore.setHomeExperience"
    />

    <SlideController :blog-scroll-container="blogScrollContainerRef">
      <div class="pointer-events-none fixed inset-0 z-10 flex h-full w-full">
        <Transition name="home-hint" mode="out-in">
          <div
            v-if="homeHint"
            class="pointer-events-auto absolute bottom-24 flex w-full justify-center sm:bottom-8"
          >
            <div
              class="motion-safe:animate-bounce text-sm tracking-widest text-[var(--stage-hint)] opacity-70"
            >
              <div v-if="siteStore.homeExperience === 'collect'" class="text-center">
                <p>抓住一张卡片，读一段时光</p>
                <p class="mt-1 text-xs tracking-wide">鼠标滚轮调整卡片大小</p>
              </div>
              <template v-else>点击{{ focusHintTarget }}进行探索</template>
            </div>
          </div>
        </Transition>

        <Transition name="focus-hint" mode="out-in">
          <div
            v-if="siteStore.isFocusing"
            class="pointer-events-auto absolute bottom-8 flex w-full justify-center"
          >
            <button
              class="motion-safe:animate-bounce cursor-pointer text-sm tracking-widest text-[var(--stage-hint)] transition-colors hover:text-[var(--stage-fg)]"
              type="button"
              @click="siteStore.exitFocus()"
            >
              沉浸模式（{{ focusHintTarget }}），点此返回
            </button>
          </div>
        </Transition>

        <div
          v-if="siteStore.mode === 'home'"
          class="pointer-events-auto absolute bottom-6 left-6 z-20"
        >
          <VisitorCountBadge
            :total="visitorCountTotal"
            :is-loading="visitorCountLoading"
            :has-error="visitorCountError"
          />
        </div>
        <div
          v-if="siteStore.mode === 'home'"
          data-panel-layer="home"
          data-panel-active="true"
          class="pointer-events-none absolute inset-0"
        />

        <div
          v-if="cachedPanelModes.has('blog')"
          ref="blogScrollContainer"
          data-blog-scroll-container
          data-panel-layer="blog"
          :data-panel-active="siteStore.mode === 'blog' ? 'true' : 'false'"
          :aria-hidden="siteStore.mode === 'blog' ? undefined : 'true'"
          data-testid="blog-panel-overlay"
          class="home-panel-cache stage-panel-gradient stage-panel-gradient--blog pointer-events-auto absolute inset-0 h-full w-full overflow-y-auto overscroll-contain p-4 pt-20 sm:p-6 sm:pt-24 md:p-8 md:pt-24 md:pl-16 lg:p-10 lg:pt-24 lg:pl-20"
          @pointerdown.capture="cancelScrollRestore"
          @scroll.passive="handleBlogScroll"
          @touchstart.capture.passive="cancelScrollRestore"
          @wheel.capture.passive="cancelScrollRestore"
        >
          <div class="flex min-h-full w-full flex-col justify-start">
            <PostPanel v-if="posts.length > 0" :posts="posts" />
            <div v-else class="home-panel-standby">
              <div class="home-panel-standby__kicker">
                {{ postsLoadFailed ? "Archive unavailable" : "Loading archive" }}
              </div>
              <p class="mt-4 w-full max-w-md text-xs leading-7 text-[var(--stage-hint)] sm:text-sm">
                {{
                  postsLoadFailed
                    ? "文章目录加载失败，请重试。"
                    : "正在装载文章目录，马上就能进入阅读。"
                }}
              </p>
              <button
                v-if="postsLoadFailed"
                type="button"
                class="mt-4 text-[var(--accent)]"
                @click="retryPosts"
              >
                重新加载
              </button>
            </div>
          </div>
        </div>

        <div
          v-if="cachedPanelModes.has('author')"
          data-panel-layer="author"
          :data-panel-active="siteStore.mode === 'author' ? 'true' : 'false'"
          :aria-hidden="siteStore.mode === 'author' ? undefined : 'true'"
          class="home-panel-cache pointer-events-auto absolute inset-0"
        >
          <div class="flex h-full w-full items-center justify-center">
            <AuthorPanel v-if="author" :active="siteStore.mode === 'author'" :author="author" />
            <div v-else class="home-panel-standby">
              <div class="home-panel-standby__kicker">
                {{ isAuthorLoading ? "Loading profile" : "Profile standby" }}
              </div>
              <p class="mt-4 max-w-md text-sm leading-7 text-[var(--stage-hint)]">
                {{
                  isAuthorLoading
                    ? "作者资料正在按需同步，面板即将展开。"
                    : "作者资料会在你进入 Author 面板时即时载入。"
                }}
              </p>
            </div>
          </div>
        </div>

        <div
          v-if="cachedPanelModes.has('friend')"
          data-panel-layer="friend"
          :data-panel-active="siteStore.mode === 'friend' ? 'true' : 'false'"
          :aria-hidden="siteStore.mode === 'friend' ? undefined : 'true'"
          class="home-panel-cache stage-panel-gradient stage-panel-gradient--friend pointer-events-auto absolute inset-0 overflow-hidden"
        >
          <FriendPanel v-if="friendLinks.length > 0" :links="friendLinks" />
          <div v-else class="home-panel-standby">
            <div class="home-panel-standby__kicker">
              {{ isFriendLinksLoading ? "Loading network" : "Network standby" }}
            </div>
            <p class="mt-4 max-w-md text-sm leading-7 text-[var(--stage-hint)]">
              {{
                isFriendLinksLoading
                  ? "友情链接正在按需接入，稍后会完整出现。"
                  : "友情链接会在你进入 Friend 面板时即时载入。"
              }}
            </p>
          </div>
        </div>

        <div
          v-if="cachedPanelModes.has('works')"
          data-panel-layer="works"
          :data-panel-active="siteStore.mode === 'works' ? 'true' : 'false'"
          :aria-hidden="siteStore.mode === 'works' ? undefined : 'true'"
          class="home-panel-cache stage-panel-gradient--works pointer-events-none absolute inset-0"
        >
          <WorksPanel :works="works" />
        </div>
      </div>

      <ReadingOverlay />
    </SlideController>
  </main>
</template>

<style scoped>
.stage-panel-gradient--blog {
  mask-image: linear-gradient(to bottom, transparent 3.75rem, #000 5rem);
}
.home-panel-cache[data-panel-active="false"] {
  content-visibility: hidden;
  pointer-events: none;
  visibility: hidden;
}
.home-panel-cache[data-panel-active="false"] :deep([data-liquid-gl-target]) {
  display: none;
}
.home-panel-standby {
  border-radius: 28px;
  border: 1px solid var(--border-subtle);
  background: var(--surface-soft);
  padding: 1.75rem 1.5rem;
  color: var(--stage-hint);
}
.home-panel-standby__kicker {
  font-size: 11px;
  letter-spacing: 0.36em;
  text-transform: uppercase;
  color: var(--stage-hint);
}
</style>
