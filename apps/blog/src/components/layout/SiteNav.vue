<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import gsap from "gsap";
import { Flip } from "gsap/Flip";

import ThemeToggle from "@/components/layout/ThemeToggle.vue";
import { useTheme } from "@/composables/useTheme";
import { useSiteStore } from "@/stores/site";
import { trackAnalyticsEvent } from "@/utils/analytics";
import { getBaseUrl } from "@/utils/base-url";
import { getRouteLocationForSiteMode } from "@/utils/site-mode";

const props = defineProps<{ activePage?: string; documentation?: boolean }>();
const siteStore = useSiteStore();
const { theme, toggleThemeAt } = useTheme();
const isOpen = shallowRef(false);
const avatarUrl = `${getBaseUrl()}nav-avatar.webp`;
const navRoot = useTemplateRef<HTMLElement>("navRoot");
const menuToggleButton = useTemplateRef<HTMLButtonElement>("menuToggleButton");

gsap.registerPlugin(Flip);
let indicatorMotion: gsap.core.Timeline | null = null;
let indicatorVersion = 0;

const navItems = [
  { id: "home", label: "Home", to: getRouteLocationForSiteMode("home") },
  { id: "works", label: "Works", to: getRouteLocationForSiteMode("works") },
  { id: "blog", label: "Blog", to: getRouteLocationForSiteMode("blog") },
  { id: "author", label: "Author", to: getRouteLocationForSiteMode("author") },
  { id: "friend", label: "Friend", to: getRouteLocationForSiteMode("friend") },
] as const;

const isActive = (id: (typeof navItems)[number]["id"]) =>
  (props.activePage ?? siteStore.mode) === id;

watch(
  () => props.activePage ?? siteStore.mode,
  async () => {
    const version = ++indicatorVersion;
    indicatorMotion?.progress(1).kill();
    const old = navRoot.value?.querySelector<HTMLElement>("[data-testid='nav-active-indicator']");
    if (
      !old ||
      !old.getBoundingClientRect().width ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const state = Flip.getState(old);
    await nextTick();
    if (version !== indicatorVersion) return;
    const next = navRoot.value?.querySelector<HTMLElement>("[data-testid='nav-active-indicator']");
    if (next)
      indicatorMotion = Flip.from(state, {
        targets: next,
        duration: 0.4,
        ease: "power3.out",
        scale: true,
      });
  },
  { flush: "pre" },
);

watch(
  () => props.activePage,
  () => {
    isOpen.value = false;
  },
);

function handleEscape(event: KeyboardEvent) {
  if (event.key === "Escape" && isOpen.value) {
    isOpen.value = false;
    menuToggleButton.value?.focus();
  }
}

function handleOutsidePointerDown(event: PointerEvent) {
  if (
    isOpen.value &&
    navRoot.value &&
    event.target instanceof Node &&
    !navRoot.value.contains(event.target)
  ) {
    isOpen.value = false;
  }
}

function handleNav() {
  siteStore.exitFocus();
  isOpen.value = false;
}

function handleToggleTheme(payload: { x: number; y: number }) {
  trackAnalyticsEvent("theme-change", { theme: theme.value === "day" ? "night" : "day" });
  toggleThemeAt(payload.x, payload.y);
}

onMounted(() => {
  window.addEventListener("keydown", handleEscape);
  window.addEventListener("pointerdown", handleOutsidePointerDown);
});

onBeforeUnmount(() => {
  indicatorVersion++;
  indicatorMotion?.kill();
  window.removeEventListener("keydown", handleEscape);
  window.removeEventListener("pointerdown", handleOutsidePointerDown);
});
</script>

<template>
  <nav
    ref="navRoot"
    aria-label="站点导航"
    data-testid="site-nav"
    :class="{
      'site-nav--docs': props.documentation,
      'site-nav--blog': props.documentation || siteStore.mode === 'blog',
    }"
    class="site-nav-gradient pointer-events-none fixed left-0 top-0 z-50 flex w-full items-center justify-between p-4 sm:p-6"
  >
    <div class="pointer-events-auto flex items-center gap-3">
      <RouterLink
        :to="getRouteLocationForSiteMode('home')"
        aria-label="WOODFISH"
        class="inline-flex cursor-pointer items-center gap-2 text-lg font-bold tracking-widest text-[var(--stage-fg)] sm:text-xl"
        @click="handleNav"
      >
        <img :src="avatarUrl" alt="木鱼的头像" width="32" height="32" class="rounded-full" />
        <span>WOODFISH</span>
      </RouterLink>
      <span data-scene-blog-dock class="site-nav__scene-dock" aria-hidden="true" />
    </div>

    <div data-testid="site-nav-wide" class="pointer-events-auto hidden items-center gap-3 lg:flex">
      <div data-nav-group="desktop" class="flex gap-8">
        <RouterLink
          v-for="item in navItems"
          :key="item.id"
          :to="item.to"
          :aria-current="isActive(item.id) ? 'page' : undefined"
          :data-nav-item="item.id"
          :class="
            isActive(item.id)
              ? 'text-[var(--accent)]'
              : 'text-[var(--stage-hint)] hover:text-[var(--stage-fg)]'
          "
          class="relative text-sm uppercase tracking-widest transition-colors"
          @click="handleNav"
        >
          <span>{{ item.label }}</span>
          <span
            v-if="isActive(item.id)"
            data-testid="nav-active-indicator"
            data-flip-id="site-navigation-indicator"
            class="absolute -bottom-2 left-0 h-px w-full bg-[var(--accent)]"
          />
        </RouterLink>
      </div>
      <button
        type="button"
        data-testid="nav-command-trigger"
        aria-label="打开全局搜索命令面板 (Ctrl+K)"
        class="site-nav__cmd"
        @click="siteStore.setCommandPaletteOpen(true)"
      >
        <span>⌘K</span>
      </button>
      <ThemeToggle
        data-nav-theme-toggle="desktop"
        :theme="theme"
        @toggle-theme="handleToggleTheme"
      />
    </div>

    <div
      data-testid="site-nav-compact"
      class="pointer-events-auto flex items-center gap-2 lg:hidden"
    >
      <ThemeToggle
        data-nav-theme-toggle="mobile"
        :theme="theme"
        @toggle-theme="handleToggleTheme"
      />
      <button
        ref="menuToggleButton"
        aria-label="Toggle Menu"
        :aria-expanded="isOpen"
        aria-controls="site-navigation-menu"
        class="p-2 text-[var(--stage-fg)] transition-colors hover:text-[var(--accent)]"
        type="button"
        @click="isOpen = !isOpen"
      >
        <svg
          aria-hidden="true"
          class="h-6 w-6"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <path
            :d="isOpen ? 'M6 18L18 6M6 6l12 12' : 'M4 6h16M4 12h16M4 18h16'"
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
          />
        </svg>
      </button>
    </div>

    <Transition name="fade-slide">
      <div
        v-if="isOpen"
        id="site-navigation-menu"
        class="pointer-events-auto absolute right-4 top-16 flex min-w-[150px] flex-col gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--background)] p-4 shadow-lg sm:right-6 sm:top-20 lg:hidden"
      >
        <RouterLink
          v-for="item in navItems"
          :key="item.id"
          :to="item.to"
          :aria-current="isActive(item.id) ? 'page' : undefined"
          :data-nav-item="item.id"
          :class="
            isActive(item.id)
              ? 'text-[var(--accent)]'
              : 'text-[var(--stage-hint)] hover:text-[var(--stage-fg)]'
          "
          class="relative w-full text-left text-sm uppercase tracking-widest transition-colors"
          @click="handleNav"
        >
          <span>{{ item.label }}</span>
          <span
            v-if="isActive(item.id)"
            data-testid="nav-active-indicator"
            class="absolute -bottom-1 left-0 h-px w-10 bg-[var(--accent)]"
          />
        </RouterLink>
      </div>
    </Transition>
  </nav>
</template>

<style scoped>
.site-nav-gradient {
  font-family:
    "Avenir Next", "IBM Plex Sans", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  height: 80px;
  padding-block: 20px;
}
.site-nav--docs {
  background: color-mix(in srgb, var(--background) 92%, transparent);
  backdrop-filter: blur(20px);
}
.site-nav-gradient.site-nav--blog {
  background: none;
  backdrop-filter: none;
}
.site-nav__scene-dock {
  display: block;
  flex: none;
  height: 1.75rem;
  width: 3.15rem;
  pointer-events: none;
}

.site-nav__cmd {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 1.9rem;
  padding: 0 0.62rem;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  background: var(--surface-soft);
  color: var(--stage-hint);
  font-size: 0.72rem;
  letter-spacing: 0.1em;
  cursor: pointer;
  transition:
    border-color 150ms ease,
    color 150ms ease;
}

.site-nav__cmd:hover {
  border-color: var(--accent);
  color: var(--stage-fg);
}

@media (max-width: 959px) {
  .site-nav-gradient {
    height: 68px;
    padding-block: 14px;
  }
}
</style>
