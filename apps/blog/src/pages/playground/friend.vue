<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import ThemeToggle from "@/components/layout/ThemeToggle.vue";
import FriendApplyDrawer from "@/components/playground/friend/FriendApplyDrawer.vue";
import FriendVariantBento from "@/components/playground/friend/FriendVariantBento.vue";
import FriendVariantEditorial from "@/components/playground/friend/FriendVariantEditorial.vue";
import FriendVariantOrbital from "@/components/playground/friend/FriendVariantOrbital.vue";
import FriendVariantSpatial from "@/components/playground/friend/FriendVariantSpatial.vue";
import {
  filterFriendItems,
  FRIEND_VARIANTS,
  normalizeFriendItems,
  parseVariantQuery,
  type FriendVariantId,
  type NormalizedFriendItem,
} from "@/components/playground/friend/friend-playground-model";
import { useTheme } from "@/composables/useTheme";
import { loadFriendLinks } from "@/content/friends";
import { getRouteLocationForSiteMode } from "@/utils/site-mode";

const route = useRoute();
const router = useRouter();
const { theme, initializeTheme, toggleThemeAt } = useTheme();

const activeVariant = shallowRef<FriendVariantId>(parseVariantQuery(route.query.v));
const searchQuery = shallowRef("");
const applyDrawerOpen = shallowRef(false);
const spatialOverviewOpen = shallowRef(false);
const loading = shallowRef(true);
const allItems = shallowRef<NormalizedFriendItem[]>([]);

const anyOverlayOpen = computed(() => applyDrawerOpen.value || spatialOverviewOpen.value);
const filteredItems = computed(() => filterFriendItems(allItems.value, searchQuery.value));
const activeMeta = computed(
  () => FRIEND_VARIANTS.find((v) => v.id === activeVariant.value) ?? FRIEND_VARIANTS[0]!,
);

watch(
  () => route.query.v,
  (raw) => {
    const parsed = parseVariantQuery(raw);
    if (parsed !== activeVariant.value) {
      activeVariant.value = parsed;
    }
  },
);

function selectVariant(next: FriendVariantId) {
  if (activeVariant.value === next && String(route.query.v ?? "") === String(next)) return;
  spatialOverviewOpen.value = false;
  activeVariant.value = next;
  void router.replace({
    query: {
      ...route.query,
      v: String(next),
    },
  });
}

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.tagName === "INPUT" ||
      target.tagName === "TEXTAREA" ||
      target.tagName === "SELECT" ||
      target.isContentEditable)
  );
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.isComposing ||
    anyOverlayOpen.value ||
    isEditable(event.target)
  ) {
    return;
  }
  if (event.key === "1") selectVariant(1);
  else if (event.key === "2") selectVariant(2);
  else if (event.key === "3") selectVariant(3);
  else if (event.key === "4") selectVariant(4);
}

onMounted(async () => {
  initializeTheme();
  document.title = "友链 UI 方案实验室 · WoodFishNest";
  window.addEventListener("keydown", onGlobalKeydown);
  try {
    const rawLinks = await loadFriendLinks();
    allItems.value = normalizeFriendItems(rawLinks);
  } finally {
    loading.value = false;
  }
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onGlobalKeydown);
});
</script>

<template>
  <main
    class="friend-lab"
    :class="{ 'is-day': theme === 'day' }"
    :data-variant="activeVariant"
  >
    <div class="friend-lab__atmosphere" aria-hidden="true" />

    <!-- Minimalist Top Utility Bar -->
    <header class="friend-lab__topbar">
      <div class="friend-lab__brand-group">
        <RouterLink :to="getRouteLocationForSiteMode('home')" class="friend-lab__brand">
          WOODFISH
        </RouterLink>
        <span class="friend-lab__sep" aria-hidden="true">/</span>
        <span class="friend-lab__lab-tag">FRIEND UI LAB · {{ activeMeta.code }}</span>
      </div>

      <div class="friend-lab__tools">
        <label class="friend-lab__search">
          <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            stroke-width="1.7"
          >
            <circle cx="9" cy="9" r="6" />
            <path d="M13.8 13.8 17.5 17.5" stroke-linecap="round" />
          </svg>
          <input
            v-model="searchQuery"
            type="search"
            placeholder="检索站名、域名或简介..."
            aria-label="检索友链"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="friend-lab__search-clear"
            aria-label="清空检索"
            @click="searchQuery = ''"
          >
            ×
          </button>
        </label>

        <button
          type="button"
          class="friend-lab__btn friend-lab__btn--accent"
          @click="applyDrawerOpen = true"
        >
          申请友链
        </button>

        <RouterLink :to="getRouteLocationForSiteMode('friend')" class="friend-lab__btn">
          原版 /friend
        </RouterLink>

        <ThemeToggle :theme="theme" @toggle-theme="(p) => toggleThemeAt(p.x, p.y)" />
      </div>
    </header>

    <!-- Active Variant Viewport -->
    <div class="friend-lab__stage">
      <div v-if="loading" class="friend-lab__loading" role="status">
        正在载入真实友链坐标…
      </div>

      <Transition v-else name="fp-view" mode="out-in">
        <FriendVariantOrbital
          v-if="activeVariant === 1"
          key="v1"
          :items="filteredItems"
          :all-items="allItems"
          :search-query="searchQuery"
          :modal-open="anyOverlayOpen"
          @open-apply="applyDrawerOpen = true"
        />
        <FriendVariantEditorial
          v-else-if="activeVariant === 2"
          key="v2"
          :items="filteredItems"
          :all-items="allItems"
          :search-query="searchQuery"
          :modal-open="anyOverlayOpen"
          @open-apply="applyDrawerOpen = true"
        />
        <FriendVariantBento
          v-else-if="activeVariant === 3"
          key="v3"
          :items="filteredItems"
          :all-items="allItems"
          :search-query="searchQuery"
          :modal-open="anyOverlayOpen"
          @open-apply="applyDrawerOpen = true"
        />
        <FriendVariantSpatial
          v-else
          key="v4"
          :items="filteredItems"
          :all-items="allItems"
          :search-query="searchQuery"
          :modal-open="applyDrawerOpen"
          @open-apply="applyDrawerOpen = true"
          @update:overlay-open="spatialOverviewOpen = $event"
        />
      </Transition>
    </div>

    <!-- Bottom Floating Capsule Switcher -->
    <nav class="friend-lab__dock" aria-label="友链 UI 方案切换">
      <div class="friend-lab__capsule">
        <button
          v-for="variant in FRIEND_VARIANTS"
          :key="variant.id"
          type="button"
          class="friend-lab__tab"
          :class="{ 'is-active': activeVariant === variant.id }"
          :aria-pressed="activeVariant === variant.id"
          :title="`${variant.code} ${variant.label}（快捷键 ${variant.id}）`"
          @click="selectVariant(variant.id)"
        >
          <span class="friend-lab__tab-code">{{ variant.code }}</span>
          <span class="friend-lab__tab-label">{{ variant.label }}</span>
        </button>
      </div>
    </nav>

    <!-- Application & Site Exchange Drawer -->
    <FriendApplyDrawer :open="applyDrawerOpen" @close="applyDrawerOpen = false" />
  </main>
</template>

<style scoped>
.friend-lab {
  --fp-glass: linear-gradient(155deg, rgba(18, 24, 44, 0.72), rgba(9, 13, 26, 0.62));
  --fp-glass-strong: linear-gradient(160deg, rgba(20, 27, 48, 0.9), rgba(10, 14, 28, 0.84));
  --fp-drawer-bg: rgba(9, 13, 25, 0.94);
  --fp-surface: rgba(255, 255, 255, 0.08);
  --fp-surface-subtle: rgba(255, 255, 255, 0.04);
  --fp-surface-elevated: rgba(14, 19, 36, 0.88);
  --fp-node-bg: rgba(12, 17, 34, 0.92);
  --fp-avatar-bg: rgba(138, 178, 255, 0.08);
  --fp-row-hover: rgba(138, 178, 255, 0.08);
  --fp-border: rgba(255, 255, 255, 0.11);
  --fp-border-strong: rgba(255, 255, 255, 0.22);
  --fp-hairline: rgba(255, 255, 255, 0.06);
  --fp-ring: rgba(255, 255, 255, 0.13);
  --fp-ring-outer: rgba(232, 180, 92, 0.3);
  --fp-specular: rgba(182, 208, 255, 0.15);
  --fp-edge-highlight: rgba(255, 255, 255, 0.14);
  --fp-shadow: 0 20px 60px rgba(0, 0, 0, 0.36);
  --fp-shadow-hover: 0 28px 72px rgba(0, 0, 0, 0.48);
  --fp-pill-active-bg: #f6f8ff;
  --fp-pill-active-fg: #070a14;
  --fp-online: #6dd5a3;
  --fp-amber: #e5b567;
  --fp-dock-bg: rgba(12, 16, 30, 0.84);
  --fp-topbar-bg: rgba(5, 5, 16, 0.72);

  position: relative;
  isolation: isolate;
  min-height: 100dvh;
  width: 100%;
  background: var(--stage-bg);
  color: var(--stage-fg);
  pointer-events: auto;
  overflow-x: clip;
}

.friend-lab.is-day {
  --fp-glass: linear-gradient(155deg, rgba(255, 254, 250, 0.92), rgba(248, 245, 238, 0.84));
  --fp-glass-strong: linear-gradient(160deg, rgba(255, 254, 251, 0.97), rgba(248, 245, 237, 0.93));
  --fp-drawer-bg: rgba(252, 250, 245, 0.97);
  --fp-surface: rgba(23, 25, 31, 0.08);
  --fp-surface-subtle: rgba(23, 25, 31, 0.045);
  --fp-surface-elevated: rgba(255, 254, 250, 0.95);
  --fp-node-bg: rgba(255, 254, 250, 0.97);
  --fp-avatar-bg: rgba(53, 88, 204, 0.08);
  --fp-row-hover: rgba(53, 88, 204, 0.065);
  --fp-border: rgba(21, 28, 40, 0.12);
  --fp-border-strong: rgba(21, 28, 40, 0.25);
  --fp-hairline: rgba(21, 28, 40, 0.07);
  --fp-ring: rgba(21, 28, 40, 0.14);
  --fp-ring-outer: rgba(155, 101, 24, 0.34);
  --fp-specular: rgba(53, 88, 204, 0.1);
  --fp-edge-highlight: rgba(255, 255, 255, 0.92);
  --fp-shadow: 0 16px 46px rgba(34, 28, 18, 0.08);
  --fp-shadow-hover: 0 22px 58px rgba(34, 28, 18, 0.13);
  --fp-pill-active-bg: #17191f;
  --fp-pill-active-fg: #fafaf7;
  --fp-online: #1f8a5b;
  --fp-amber: #a66a16;
  --fp-dock-bg: rgba(255, 254, 250, 0.9);
  --fp-topbar-bg: rgba(250, 250, 247, 0.84);
}

.friend-lab__atmosphere {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(ellipse 66% 44% at 12% 0%, rgba(138, 178, 255, 0.095), transparent 64%),
    radial-gradient(ellipse 52% 42% at 88% 96%, rgba(255, 211, 106, 0.045), transparent 64%),
    radial-gradient(circle at 1px 1px, rgba(255, 255, 255, 0.045) 1px, transparent 0);
  background-size:
    100% 100%,
    100% 100%,
    36px 36px;
}

.friend-lab.is-day .friend-lab__atmosphere {
  background:
    radial-gradient(ellipse 66% 44% at 12% 0%, rgba(53, 88, 204, 0.065), transparent 64%),
    radial-gradient(ellipse 52% 42% at 88% 96%, rgba(155, 101, 24, 0.05), transparent 64%),
    radial-gradient(circle at 1px 1px, rgba(21, 28, 40, 0.055) 1px, transparent 0);
  background-size:
    100% 100%,
    100% 100%,
    36px 36px;
}

.friend-lab__topbar {
  position: sticky;
  top: 0;
  z-index: 35;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px clamp(16px, 3.2vw, 40px);
  border-bottom: 1px solid var(--fp-border);
  background: var(--fp-topbar-bg);
  backdrop-filter: blur(20px);
}

.friend-lab__brand-group {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.friend-lab__brand {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: 0.16em;
  color: var(--stage-fg);
  white-space: nowrap;
}

.friend-lab__sep {
  color: var(--fp-border-strong);
}

.friend-lab__lab-tag {
  font-size: 11px;
  letter-spacing: 0.16em;
  color: var(--stage-hint);
  white-space: nowrap;
}

.friend-lab__tools {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.friend-lab__search {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  width: clamp(180px, 20vw, 260px);
  height: 38px;
  padding: 0 12px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint);
  transition:
    border-color 160ms ease,
    background 160ms ease;
}

.friend-lab__search:focus-within {
  border-color: var(--accent);
  background: var(--fp-surface);
  color: var(--stage-fg);
}

.friend-lab__search svg {
  width: 14px;
  height: 14px;
  flex-shrink: 0;
}

.friend-lab__search input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--stage-fg);
  font-size: 12.5px;
  outline: none;
}

.friend-lab__search input::placeholder {
  color: var(--stage-hint);
}

.friend-lab__search-clear {
  border: 0;
  padding: 0 2px;
  background: transparent;
  color: var(--stage-hint);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}

.friend-lab__btn {
  height: 38px;
  padding: 0 14px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
  color: var(--stage-hint-strong);
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  cursor: pointer;
  transition:
    border-color 160ms ease,
    color 160ms ease,
    background 160ms ease;
}

.friend-lab__btn:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
  background: var(--fp-surface);
}

.friend-lab__btn--accent {
  border-color: color-mix(in srgb, var(--accent) 44%, var(--fp-border));
  color: var(--accent);
}

.friend-lab__btn--accent:hover {
  border-color: var(--accent);
  color: var(--stage-fg);
}

/* Main Stage with generous bottom padding so floating dock never overlaps content.
   Intentionally omit z-index so child fixed modals participate in .friend-lab's stacking context above topbar/dock. */
.friend-lab__stage {
  position: relative;
  padding: clamp(24px, 3.2vw, 40px) clamp(16px, 3.2vw, 40px) 120px;
}

.friend-lab__loading {
  padding: 120px 16px;
  text-align: center;
  font-size: 14px;
  color: var(--stage-hint);
}

/* Bottom Floating Capsule Switcher */
.friend-lab__dock {
  position: fixed;
  left: 50%;
  bottom: max(18px, env(safe-area-inset-bottom, 18px));
  transform: translateX(-50%);
  z-index: 42;
  max-width: calc(100vw - 24px);
}

.friend-lab__capsule {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px;
  border: 1px solid var(--fp-border-strong);
  border-radius: 999px;
  background: var(--fp-dock-bg);
  backdrop-filter: blur(24px);
  box-shadow:
    0 18px 48px rgba(0, 0, 0, 0.3),
    inset 0 1px 0 var(--fp-edge-highlight);
}

.friend-lab__tab {
  height: 40px;
  padding: 0 16px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--stage-hint);
  font-size: 12.5px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 200ms ease,
    color 180ms ease;
}

.friend-lab__tab:hover {
  color: var(--stage-fg);
}

.friend-lab__tab.is-active {
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
}

.friend-lab__tab-code {
  font-size: 10.5px;
  letter-spacing: 0.08em;
  opacity: 0.7;
  font-variant-numeric: tabular-nums;
}

.friend-lab__tab.is-active .friend-lab__tab-code {
  opacity: 0.85;
}

.fp-view-enter-active,
.fp-view-leave-active {
  transition:
    opacity 200ms ease,
    transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

.fp-view-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.fp-view-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (max-width: 900px) {
  .friend-lab__topbar {
    flex-wrap: wrap;
    gap: 10px;
  }

  .friend-lab__tools {
    width: 100%;
    flex-wrap: wrap;
  }

  .friend-lab__search {
    flex: 1 1 180px;
    width: auto;
  }
}

@media (max-width: 640px) {
  .friend-lab__lab-tag,
  .friend-lab__sep {
    display: none;
  }

  .friend-lab__btn {
    padding: 0 11px;
    font-size: 11.5px;
    height: 36px;
  }

  .friend-lab__search {
    height: 36px;
  }

  .friend-lab__stage {
    padding: 20px 14px 114px;
  }

  .friend-lab__capsule {
    padding: 4px;
    gap: 2px;
  }

  .friend-lab__tab {
    height: 38px;
    padding: 0 10px;
    font-size: 11.5px;
    gap: 4px;
  }

  .friend-lab__tab-code {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .fp-view-enter-active,
  .fp-view-leave-active,
  .friend-lab__tab,
  .friend-lab__btn {
    transition: none;
  }
}
</style>
