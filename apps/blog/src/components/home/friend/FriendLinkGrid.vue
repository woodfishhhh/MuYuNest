<script setup lang="ts">
import { computed } from "vue";
import FriendLinkCard from "@/components/home/friend/FriendLinkCard.vue";
import type { FriendLinkData } from "@/types/content";

const props = defineProps<{ links: FriendLinkData[] }>();

const waterfallColumns = computed(() => {
  const columns: { id: string; link: FriendLinkData }[][] = [[], []];
  const heights = [0, 0];
  props.links.forEach((link, index) => {
    const col = heights[0] <= heights[1] ? 0 : 1;
    columns[col].push({ id: `${link.name}-${link.link}-${index}`, link });
    heights[col] += 124 + Math.max(1, Math.ceil((link.descr?.length ?? 0) / 24)) * 28;
  });
  return columns;
});
</script>

<template>
  <div data-testid="friend-waterfall-scroller" class="friend-waterfall-scroller">
    <div data-testid="friend-waterfall-grid" class="friend-waterfall-grid">
      <section
        v-for="(column, idx) in waterfallColumns"
        :key="idx"
        data-testid="friend-waterfall-column"
        class="friend-waterfall-column"
      >
        <TransitionGroup name="friend-card-list" tag="div" class="friend-waterfall-column__cards">
          <FriendLinkCard v-for="card in column" :key="card.id" :link="card.link" :rotate-deg="0" />
        </TransitionGroup>
      </section>
    </div>
  </div>
</template>

<style scoped>
.friend-waterfall-scroller {
  min-height: max-content;
  overflow: visible;
  padding: 0.35rem 0.65rem 1.8rem;
}
.friend-waterfall-grid {
  display: grid;
  align-items: start;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 1.05rem;
}
.friend-waterfall-column,
.friend-waterfall-column__cards {
  display: grid;
  align-content: start;
  gap: 1.05rem;
  min-width: 0;
}
.friend-waterfall-column {
  padding-block: 0.35rem;
}
.friend-card-list-enter-active,
.friend-card-list-leave-active,
.friend-card-list-move {
  transition:
    opacity 260ms ease,
    transform 260ms cubic-bezier(0.2, 0.8, 0.2, 1);
}
.friend-card-list-enter-from,
.friend-card-list-leave-to {
  opacity: 0;
  transform: translateY(18px);
}
@media (max-width: 639px) {
  .friend-waterfall-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
  }
  .friend-waterfall-column,
  .friend-waterfall-column__cards {
    gap: 1rem;
  }
}
@media (min-width: 768px) {
  .friend-waterfall-scroller {
    padding: 0.5rem 0.9rem 2.2rem;
  }
  .friend-waterfall-grid,
  .friend-waterfall-column,
  .friend-waterfall-column__cards {
    gap: 1.25rem;
  }
}
@media (prefers-reduced-motion: reduce) {
  .friend-card-list-enter-active,
  .friend-card-list-leave-active,
  .friend-card-list-move {
    transition: none;
  }
}
</style>
