<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import ThemeToggle from "@/components/layout/ThemeToggle.vue";
import { useTheme } from "@/composables/useTheme";
import {
  applyMagneticPointerStyle,
  DEFAULT_MAGNETIC_POINTER_STYLE,
  initializeMagneticPointerStyle,
  type MagneticPointerStyle,
} from "@/utils/magnetic-pointer";
import { getRouteLocationForSiteMode } from "@/utils/site-mode";

const props = defineProps<{ edition: "01" | "02" }>();

interface PointerOption {
  code: string;
  detail: string;
  id: MagneticPointerStyle;
  name: string;
}

const LAB_CONFIG: Record<
  "01" | "02",
  {
    title: string;
    docTitle: string;
    testId: string;
    eyebrow: string;
    heading: string;
    siblingPath: string;
    siblingLabel: string;
    options: readonly PointerOption[];
  }
> = {
  "01": {
    title: "POINTER LAB / 01",
    docTitle: "Magnetic Pointer Playground | Woodfish",
    testId: "magnetic-pointer-playground",
    eyebrow: "MAGNETIC POINTER",
    heading: "选择光标材质",
    siblingPath: "/playground/magnetic-pointer-02",
    siblingLabel: "LAB 02",
    options: [
      { code: "01", id: "corners", name: "四角锁定", detail: "透明中心 · 几何切线" },
      { code: "02", id: "glass", name: "雾面玻璃", detail: "柔和填充 · 液态高光" },
      { code: "03", id: "precision", name: "精密线框", detail: "细密虚线 · 技术标记" },
      { code: "04", id: "inverse", name: "反相墨块", detail: "黑白反相 · 强烈聚焦" },
    ],
  },
  "02": {
    title: "POINTER LAB / 02",
    docTitle: "Corner Pointer Studies | Woodfish",
    testId: "magnetic-pointer-playground-02",
    eyebrow: "CORNER SYSTEM",
    heading: "四角锁定变体",
    siblingPath: "/playground/magnetic-pointer",
    siblingLabel: "LAB 01",
    options: [
      { code: "01", id: "corners", name: "基准四角", detail: "原始比例 / 柔和蓝光" },
      { code: "01A", id: "corners-hairline", name: "极细角标", detail: "一像素线 / 无外发光" },
      { code: "01B", id: "corners-axis", name: "坐标刻度", detail: "四边刻度 / 空心圆点" },
      { code: "01C", id: "corners-contrast", name: "信号切角", detail: "高对比角 / 蓝色焦点" },
    ],
  },
};

const config = computed(() => LAB_CONFIG[props.edition]);
const activeStyle = ref<MagneticPointerStyle>(DEFAULT_MAGNETIC_POINTER_STYLE);
const activeOption = computed(
  () => config.value.options.find((opt) => opt.id === activeStyle.value) ?? config.value.options[0],
);
const { theme, toggleThemeAt } = useTheme();

function selectStyle(style: MagneticPointerStyle) {
  activeStyle.value = applyMagneticPointerStyle(style);
}

onMounted(() => {
  document.title = config.value.docTitle;
  const stored = initializeMagneticPointerStyle();
  if (props.edition === "02" && !config.value.options.some((opt) => opt.id === stored)) {
    activeStyle.value = applyMagneticPointerStyle("corners");
    return;
  }
  activeStyle.value = stored;
});
</script>

<template>
  <main class="pointer-lab" :data-testid="config.testId">
    <header class="pointer-lab__header">
      <RouterLink :to="getRouteLocationForSiteMode('home')" class="pointer-lab__brand"
        >WOODFISH</RouterLink
      >
      <span class="pointer-lab__mono">{{ config.title }}</span>
      <nav aria-label="Playground navigation" class="pointer-lab__actions">
        <RouterLink :to="config.siblingPath">{{ config.siblingLabel }}</RouterLink>
        <RouterLink :to="getRouteLocationForSiteMode('works')">返回 Works</RouterLink>
        <ThemeToggle :theme="theme" @toggle-theme="(p) => toggleThemeAt(p.x, p.y)" />
      </nav>
    </header>

    <div class="pointer-lab__body">
      <aside class="pointer-lab__rail">
        <div class="pointer-lab__intro">
          <p class="pointer-lab__mono">{{ config.eyebrow }}</p>
          <h1>{{ config.heading }}</h1>
          <p class="pointer-lab__active">
            当前生效：<strong>{{ activeOption.code }} / {{ activeOption.name }}</strong>
          </p>
        </div>

        <div aria-label="磁力光标样式" class="pointer-lab__options" role="radiogroup">
          <button
            v-for="opt in config.options"
            :key="opt.id"
            :aria-checked="activeStyle === opt.id"
            class="pointer-opt"
            :class="{ 'pointer-opt--active': activeStyle === opt.id }"
            :data-style="opt.id"
            :data-magnetic-pointer="edition === '02' ? `corner-study-${opt.id}` : undefined"
            role="radio"
            type="button"
            @click="selectStyle(opt.id)"
          >
            <span class="pointer-lab__mono">{{ opt.code }}</span>
            <span class="pointer-opt__copy">
              <strong>{{ opt.name }}</strong>
              <small>{{ opt.detail }}</small>
            </span>
          </button>
        </div>
      </aside>

      <section class="pointer-lab__stage" aria-label="磁力光标预览">
        <div class="pointer-lab__stage-meta pointer-lab__mono">
          <span>LIVE / {{ activeOption.code }}</span>
          <span>{{ activeOption.detail }}</span>
        </div>
        <div class="pointer-lab__cards">
          <article class="pointer-card">
            <span class="pointer-lab__mono">01 / WEBGL</span>
            <h2>{{ edition === "01" ? "WoodFishNest" : "Liquid Orbit" }}</h2>
            <p>Three.js 场景、折射玻璃与克制的蓝色信号。</p>
            <div class="pointer-card__links">
              <a href="#live" data-magnetic-pointer="playground-live" @click.prevent>进入项目</a>
              <a href="#source" data-magnetic-pointer="playground-source" @click.prevent>GitHub</a>
            </div>
          </article>
          <article class="pointer-card">
            <span class="pointer-lab__mono">02 / INTERACTION</span>
            <h2>{{ edition === "01" ? "Orbit Signal" : "Pointer Field" }}</h2>
            <p>克制的线条、轻量高光与黑白场景中的蓝色信号。</p>
            <button
              class="pointer-card__btn"
              data-magnetic-pointer="playground-command"
              type="button"
            >
              OPEN CASE
            </button>
          </article>
        </div>
      </section>
    </div>
  </main>
</template>

<style scoped>
.pointer-lab {
  min-height: 100dvh;
  overflow-x: hidden;
  background:
    linear-gradient(color-mix(in srgb, var(--stage-fg) 3%, transparent) 1px, transparent 1px) 0 0 /
      44px 44px,
    linear-gradient(90deg, color-mix(in srgb, var(--stage-fg) 3%, transparent) 1px, transparent 1px)
      0 0 / 44px 44px,
    var(--stage-bg);
  color: var(--stage-fg);
  pointer-events: auto;
}
.pointer-lab__header {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 1.25rem;
  min-height: 4.75rem;
  padding-inline: clamp(1rem, 3vw, 3rem);
  border-bottom: 1px solid var(--border-subtle);
}
.pointer-lab__brand {
  font-size: 1rem;
  font-weight: 700;
  color: var(--stage-fg);
  text-decoration: none;
}
.pointer-lab__mono {
  color: var(--stage-hint);
  font-family: var(--font-mono);
  font-size: 0.72rem;
  letter-spacing: 0.08em;
}
.pointer-lab__actions {
  display: flex;
  align-items: center;
  gap: 1rem;
}
.pointer-lab__actions a {
  color: var(--stage-hint-strong);
  font-family: var(--font-mono);
  font-size: 0.72rem;
  text-decoration: none;
}
.pointer-lab__actions a:hover {
  color: var(--accent);
}
.pointer-lab__body {
  display: grid;
  grid-template-columns: minmax(260px, 340px) minmax(0, 1fr);
  gap: 2rem;
  max-width: 1200px;
  margin: 0 auto;
  padding: clamp(1.5rem, 4vw, 3rem);
}
.pointer-lab__intro h1 {
  margin: 0.35rem 0 0.5rem;
  font-size: 1.6rem;
  font-weight: 600;
}
.pointer-lab__active {
  font-size: 0.82rem;
  color: var(--stage-hint);
}
.pointer-lab__options {
  display: grid;
  gap: 0.65rem;
  margin-top: 1.25rem;
}
.pointer-opt {
  display: grid;
  grid-template-columns: 2.6rem 1fr;
  align-items: center;
  gap: 0.75rem;
  padding: 0.85rem 1rem;
  text-align: left;
  border: 1px solid var(--border-subtle);
  border-radius: 10px;
  background: var(--surface-soft);
  color: inherit;
  cursor: pointer;
  transition:
    border-color 0.2s ease,
    background-color 0.2s ease;
}
.pointer-opt--active {
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
}
.pointer-opt__copy {
  display: grid;
  gap: 0.2rem;
}
.pointer-opt__copy small {
  color: var(--stage-hint);
  font-size: 0.78rem;
}
.pointer-lab__stage-meta {
  display: flex;
  justify-content: space-between;
  margin-bottom: 1rem;
}
.pointer-lab__cards {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 1.25rem;
}
.pointer-card {
  display: grid;
  gap: 0.75rem;
  padding: 1.5rem;
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  background: var(--surface-1);
}
.pointer-card h2 {
  margin: 0;
  font-size: 1.25rem;
}
.pointer-card p {
  margin: 0;
  color: var(--stage-hint);
  font-size: 0.88rem;
  line-height: 1.6;
}
.pointer-card__links {
  display: flex;
  gap: 1rem;
}
.pointer-card__links a,
.pointer-card__btn {
  padding: 0.45rem 0.9rem;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: transparent;
  color: var(--stage-fg);
  font-size: 0.82rem;
  text-decoration: none;
  cursor: pointer;
}
@media (max-width: 820px) {
  .pointer-lab__body {
    grid-template-columns: 1fr;
  }
}
</style>
