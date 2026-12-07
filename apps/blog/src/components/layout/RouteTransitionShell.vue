<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  provide,
  reactive,
  shallowRef,
  watch,
} from "vue";
import { RouterView, useRoute, useRouter } from "vue-router";
import gsap from "gsap";

import DocsLayout from "@/components/docs/DocsLayout.vue";
import SiteNav from "@/components/layout/SiteNav.vue";
import { docsPageKey, type DocsPageState } from "@/composables/useDocsPage";
import { playRouteTransition } from "@/composables/useRouteTransitionOrchestrator";
import { docsArrival, isDocsPath, reducedDocsMotion } from "@/motion/docs-motion";
import { resolveTransitionIntent } from "@/motion/route-transition-intent";
import { useSiteStore, type SiteMode } from "@/stores/site";
import { resolveSiteModeFromRoute } from "@/utils/site-mode";

declare const __BLOG_WEB_OUTLET__: string | undefined;
const useRouterView =
  typeof __BLOG_WEB_OUTLET__ === "string" && __BLOG_WEB_OUTLET__ === "RouterView";

const ThreeSceneCanvas = defineAsyncComponent(
  () => import("@/components/scene/ThreeSceneCanvas.vue"),
);
const HomeView = defineAsyncComponent(() => import("@/views/HomeView.vue"));
const CommandPalette = defineAsyncComponent(
  () => import("@/components/layout/CommandPalette.vue"),
);

interface Snapshot {
  routeName: string | null;
  siteMode: SiteMode;
  activePostSlug: string | null;
}

const HOME_ROUTE_NAMES = new Set([
  "home",
  "author",
  "author-page",
  "author-page-root",
  "friend",
  "works",
]);
const SCENE_ROUTE_NAMES = new Set([...HOME_ROUTE_NAMES, "blog", "post"]);

const route = useRoute();
const router = useRouter();
const siteStore = useSiteStore();
const commandPaletteMounted = shallowRef(false);

watch(
  () => siteStore.commandPaletteOpen,
  (open) => {
    if (!open) return;
    commandPaletteMounted.value = true;
    if (typeof document !== "undefined") {
      document.querySelectorAll<HTMLDialogElement>("dialog[open]").forEach((dialog) => {
        dialog.close();
      });
    }
  },
  { immediate: true },
);
const docsPage = reactive<DocsPageState>({
  owner: null,
  topics: [],
  currentSlug: "",
  ready: false,
});
provide(docsPageKey, docsPage);

const routeNameStr = computed(() => (typeof route.name === "string" ? route.name : ""));
const isDocsRoute = computed(() => route.name === "blog" || route.name === "post");
const isHomeRoute = computed(() => HOME_ROUTE_NAMES.has(routeNameStr.value));
const isSceneRoute = computed(() => SCENE_ROUTE_NAMES.has(routeNameStr.value));
const activeNavPage = computed(() =>
  route.name === "post" ? "blog" : (resolveSiteModeFromRoute(route) ?? undefined),
);

let finishDeparture: (() => void) | undefined;
const removeDepartureGuard = router?.beforeEach((to, from) => {
  finishDeparture?.();
  if (
    !isDocsPath(to.path) ||
    isDocsPath(from.path) ||
    !from.name ||
    reducedDocsMotion() ||
    to.name === "blog"
  )
    return;
  const stage = document.querySelector<HTMLElement>("[data-route-stage]");
  if (!stage) return;
  return new Promise<void>((resolve) => {
    const context = gsap.context(() => {
      gsap.to(stage, {
        scale: 0.985,
        opacity: 0.18,
        duration: 0.16,
        ease: "power2.in",
        onComplete: () => finishDeparture?.(),
      });
    });
    finishDeparture = () => {
      context.revert();
      finishDeparture = undefined;
      resolve();
    };
  });
});

watch(
  () => route.path,
  (_to, from) => {
    docsArrival.fromPath = from;
  },
  { flush: "sync" },
);
watch(
  routeNameStr,
  (name) => {
    if (HOME_ROUTE_NAMES.has(name)) document.title = "WoodFishNest | 木鱼的鱼窝";
  },
  { immediate: true },
);

let initialized = false;
let previousSnapshot: Snapshot = {
  routeName: null,
  siteMode: siteStore.mode,
  activePostSlug: siteStore.activePostSlug,
};

function isEditableTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

function handleGlobalShortcut(event: KeyboardEvent) {
  if (event.altKey || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    if (
      !siteStore.commandPaletteOpen &&
      (isEditableTarget(event.target) || isEditableTarget(document.activeElement))
    ) {
      return;
    }
    event.preventDefault();
    siteStore.setCommandPaletteOpen(!siteStore.commandPaletteOpen);
  }
}

onMounted(() => {
  window.addEventListener("keydown", handleGlobalShortcut);
  previousSnapshot = {
    routeName: routeNameStr.value || null,
    siteMode: siteStore.mode,
    activePostSlug: siteStore.activePostSlug,
  };
});

watch(
  () => [routeNameStr.value || null, siteStore.mode, siteStore.activePostSlug] as const,
  ([routeName, siteMode, activePostSlug]) => {
    const intent = resolveTransitionIntent({
      fromRouteName: previousSnapshot.routeName,
      toRouteName: routeName,
      fromSiteMode: previousSnapshot.siteMode,
      toSiteMode: siteMode,
      fromActivePostSlug: previousSnapshot.activePostSlug,
      toActivePostSlug: activePostSlug,
      isInitialNavigation: !initialized,
    });
    previousSnapshot = { routeName, siteMode, activePostSlug };
    initialized = true;
    if (intent.type === "none" || routeName === "blog" || routeName === "post") return;
    void playRouteTransition({ kind: intent.type, directEntry: intent.directEntry });
  },
  { flush: "post" },
);

onBeforeUnmount(() => {
  window.removeEventListener("keydown", handleGlobalShortcut);
  removeDepartureGuard?.();
  finishDeparture?.();
});
</script>

<template>
  <div data-route-shell class="route-transition-shell">
    <SiteNav v-if="isSceneRoute" :active-page="activeNavPage" :documentation="isDocsRoute" />
    <CommandPalette v-if="commandPaletteMounted" />
    <div data-transition-scrim class="route-transition-scrim" />
    <div data-transition-blade class="route-transition-blade" />
    <div v-if="isSceneRoute" class="fixed inset-0 z-[1] h-full w-full" data-scene-layer>
      <div class="absolute inset-0 z-0">
        <ThreeSceneCanvas />
      </div>
    </div>
    <div data-route-stage class="route-transition-stage">
      <HomeView v-if="isHomeRoute" key="home-family" data-route-view />
      <DocsLayout
        v-if="isDocsRoute"
        :topics="docsPage.topics"
        :current-slug="docsPage.currentSlug"
        :ready="docsPage.ready"
        @scroll="docsPage.onScroll?.($event)"
      >
        <RouterView v-if="useRouterView" v-slot="{ Component, route: routeView }">
          <component :is="Component" :key="routeView.path" data-route-view />
        </RouterView>
        <NuxtPage v-else v-slot="{ Component, route: routeView }">
          <component :is="Component" :key="routeView.path" data-route-view />
        </NuxtPage>
      </DocsLayout>
      <RouterView v-else-if="useRouterView" v-slot="{ Component, route: routeView }">
        <component v-if="!isHomeRoute" :is="Component" :key="routeView.path" data-route-view />
      </RouterView>
      <NuxtPage v-else v-slot="{ Component, route: routeView }">
        <component v-if="!isHomeRoute" :is="Component" :key="routeView.path" data-route-view />
      </NuxtPage>
    </div>
  </div>
</template>

<style scoped>
.route-transition-shell {
  position: relative;
  min-height: 100dvh;
}
.route-transition-stage {
  position: relative;
  min-height: 100dvh;
  z-index: 2;
  pointer-events: none;
}
.route-transition-scrim {
  position: fixed;
  inset: 0;
  z-index: 120;
  pointer-events: none;
  opacity: 0;
  background: var(--route-transition-scrim-bg);
}
.route-transition-blade {
  position: fixed;
  inset: -12% -20%;
  z-index: 121;
  pointer-events: none;
  opacity: 0;
  background: linear-gradient(
    100deg,
    transparent 22%,
    rgba(255, 255, 255, 0.18) 50%,
    transparent 78%
  );
}
</style>
