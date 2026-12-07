<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import { useRoute, useRouter } from "vue-router";

import { useTheme } from "@/composables/useTheme";
import { getPostSummaries } from "@/content/posts";
import {
  buildPostCommandItems,
  buildStaticCommandItems,
  searchCommandItems,
  type CommandItem,
} from "@/content/search-index";
import { useSiteStore } from "@/stores/site";

const siteStore = useSiteStore();
const route = useRoute();
const router = useRouter();
const { toggleThemeAt } = useTheme();

const query = shallowRef("");
const activeIndex = shallowRef(0);
const postItems = shallowRef<CommandItem[]>([]);
const staticItems = buildStaticCommandItems();
const inputRef = useTemplateRef<HTMLInputElement>("inputRef");

let postsRequested = false;

const allItems = computed(() => [...staticItems, ...postItems.value]);
const results = computed(() => searchCommandItems(allItems.value, query.value, 18));

async function ensurePosts() {
  if (postsRequested) return;
  postsRequested = true;
  try {
    postItems.value = buildPostCommandItems(await getPostSummaries());
  } catch {
    postsRequested = false;
  }
}

function close() {
  siteStore.setCommandPaletteOpen(false);
}

function execute(item: CommandItem) {
  close();
  const action = item.action;
  if (action.kind === "work") {
    siteStore.goWorks();
    siteStore.inspectWork(action.slug);
    void router.push({ name: "works", query: { work: action.slug } });
    return;
  }
  if (action.kind === "post") {
    void router.push(`/posts/${action.slug}`);
    return;
  }
  if (action.kind === "route") {
    void router.push({ name: action.name });
    return;
  }
  if (action.kind === "toggle-theme") {
    toggleThemeAt(window.innerWidth * 0.5, 40);
    return;
  }
  if (action.kind === "toggle-works-view") {
    const onWorks = route.name === "works" && siteStore.mode === "works";
    const nextView = onWorks
      ? siteStore.worksViewMode === "orbit"
        ? "case"
        : "orbit"
      : "case";
    if (onWorks) {
      siteStore.setWorksViewMode(nextView);
    } else {
      siteStore.goWorks(nextView);
      void router.push({ name: "works" });
    }
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (!siteStore.commandPaletteOpen) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    close();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (results.value.length) activeIndex.value = (activeIndex.value + 1) % results.value.length;
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    event.stopImmediatePropagation();
    if (results.value.length) {
      activeIndex.value = (activeIndex.value - 1 + results.value.length) % results.value.length;
    }
  } else if (event.key === "Enter") {
    if (event.isComposing || event.keyCode === 229) return;
    const selected = results.value[activeIndex.value];
    if (selected) {
      event.preventDefault();
      event.stopImmediatePropagation();
      execute(selected);
    }
  }
}

watch(results, () => {
  activeIndex.value = 0;
});

watch(
  () => siteStore.commandPaletteOpen,
  async (open) => {
    if (!open) return;
    query.value = "";
    activeIndex.value = 0;
    void ensurePosts();
    await nextTick();
    inputRef.value?.focus();
  },
  { immediate: true },
);

onMounted(() => window.addEventListener("keydown", handleKeydown, true));
onBeforeUnmount(() => window.removeEventListener("keydown", handleKeydown, true));
</script>

<template>
  <Transition name="cmd-fade">
    <div
      v-if="siteStore.commandPaletteOpen"
      class="cmd-backdrop"
      data-testid="command-palette"
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      @click.self="close"
    >
      <div class="cmd-panel">
        <div class="cmd-input-row">
          <span class="cmd-icon" aria-hidden="true">⌘</span>
          <input
            ref="inputRef"
            v-model="query"
            type="text"
            inputmode="search"
            autocomplete="off"
            spellcheck="false"
            class="cmd-input"
            data-testid="command-palette-input"
            aria-label="搜索项目、文章或操作"
            placeholder="搜索 FileTomb、作品、文章或快捷操作…"
          />
          <kbd class="cmd-kbd">ESC</kbd>
        </div>

        <ul v-if="results.length" class="cmd-list" role="listbox" aria-label="匹配结果">
          <li v-for="(item, index) in results" :key="item.id">
            <button
              type="button"
              class="cmd-item"
              :class="{ 'is-active': index === activeIndex }"
              :data-cmd-id="item.id"
              @mouseenter="activeIndex = index"
              @click="execute(item)"
            >
              <div class="cmd-item__main">
                <strong>{{ item.title }}</strong>
                <span>{{ item.subtitle }}</span>
              </div>
              <span class="cmd-item__badge">{{ item.badge }}</span>
            </button>
          </li>
        </ul>

        <p v-else class="cmd-empty">没有匹配的项目或文章，试试输入 FileTomb、obituary 或技术关键词。</p>

        <footer class="cmd-footer">
          <span>↑↓ 选择</span>
          <span>↵ 打开</span>
          <span>共 {{ results.length }} 项</span>
        </footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.cmd-backdrop {
  position: fixed;
  inset: 0;
  z-index: 95;
  display: grid;
  align-items: start;
  justify-items: center;
  padding: clamp(4.5rem, 11vh, 7.5rem) 1rem 1.5rem;
  background: color-mix(in srgb, var(--stage-bg) 56%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
  pointer-events: auto;
}

.cmd-panel {
  width: min(100%, 38rem);
  overflow: hidden;
  border: 1px solid var(--border-strong);
  border-radius: 14px;
  background: color-mix(in srgb, var(--stage-bg) 90%, var(--surface-soft));
  box-shadow: 0 28px 90px rgba(0, 0, 0, 0.45);
  color: var(--stage-fg);
}

.cmd-input-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.9rem 1.1rem;
  border-bottom: 1px solid var(--border-subtle);
}

.cmd-icon {
  color: var(--accent);
  font-size: 0.95rem;
}

.cmd-input {
  width: 100%;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--stage-fg);
  font-size: 0.95rem;
  outline: none;
}

.cmd-kbd {
  flex: none;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  padding: 0.18rem 0.45rem;
  font-size: 0.65rem;
  letter-spacing: 0.1em;
  color: var(--stage-hint);
}

.cmd-list {
  max-height: min(56dvh, 24rem);
  overflow-y: auto;
  margin: 0;
  padding: 0.45rem;
  list-style: none;
}

.cmd-item {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 0.85rem;
  border: 0;
  border-radius: 9px;
  padding: 0.65rem 0.8rem;
  background: transparent;
  color: var(--stage-fg);
  text-align: left;
  cursor: pointer;
  transition: background-color 120ms ease;
}

.cmd-item.is-active {
  background: var(--surface-soft);
}

.cmd-item__main {
  min-width: 0;
  display: grid;
  gap: 0.15rem;
}

.cmd-item__main strong {
  font-size: 0.88rem;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-item__main span {
  font-size: 0.74rem;
  color: var(--stage-hint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.cmd-item__badge {
  flex: none;
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  padding: 0.16rem 0.55rem;
  font-size: 0.62rem;
  letter-spacing: 0.12em;
  color: var(--accent);
}

.cmd-empty {
  margin: 0;
  padding: 2rem 1.25rem;
  text-align: center;
  font-size: 0.84rem;
  color: var(--stage-hint);
}

.cmd-footer {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.6rem 1.1rem;
  border-top: 1px solid var(--border-subtle);
  font-size: 0.7rem;
  letter-spacing: 0.08em;
  color: var(--stage-hint);
}

.cmd-footer span:last-child {
  margin-left: auto;
}

.cmd-fade-enter-active,
.cmd-fade-leave-active {
  transition: opacity 150ms ease;
}

.cmd-fade-enter-from,
.cmd-fade-leave-to {
  opacity: 0;
}
</style>
