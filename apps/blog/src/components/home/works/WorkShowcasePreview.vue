<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { useRouter } from "vue-router";

import { useTheme } from "@/composables/useTheme";

const props = defineProps<{ slug: string }>();

const { theme, toggleThemeAt } = useTheme();
let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}

// FileTomb interactive safe-recycle & TTL demo
interface TombItem {
  id: string;
  path: string;
  ttl: string;
  buried: boolean;
}
const tombItems = reactive<TombItem[]>([
  { id: "thesis", path: "notes/thesis-final.md", ttl: "长期保留", buried: false },
  { id: "debug", path: "scratch/debug-trace.log", ttl: "24h 自动清理", buried: false },
  { id: "draft", path: "assets/draft-export/", ttl: "7d 自动清理", buried: true },
]);
const buriedCount = computed(() => tombItems.filter((item) => item.buried).length);

function toggleBury(item: TombItem) {
  item.buried = !item.buried;
}

function restoreAllTomb() {
  for (const item of tombItems) item.buried = false;
}

// WeatherDemo interactive monochrome station
const WEATHER_CITIES = [
  { id: "nanchang", name: "南昌", temp: "22°", cond: "晴朗", humidity: "48%", wind: "2.4 m/s" },
  { id: "tokyo", name: "东京", temp: "18°", cond: "薄云", humidity: "56%", wind: "3.8 m/s" },
  { id: "reykjavik", name: "雷克雅未克", temp: "4°", cond: "微雨", humidity: "79%", wind: "6.1 m/s" },
] as const;
const activeCityId = ref<(typeof WEATHER_CITIES)[number]["id"]>("nanchang");
const activeCity = computed(
  () => WEATHER_CITIES.find((c) => c.id === activeCityId.value) ?? WEATHER_CITIES[0],
);

// Pretext interactive 3D wireframe cube
const cubeAngle = reactive({ x: -22, y: 34 });
function handleCubePointer(event: PointerEvent) {
  const el = event.currentTarget as HTMLElement | null;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const nx = ((event.clientX - rect.left) / Math.max(rect.width, 1) - 0.5) * 2;
  const ny = ((event.clientY - rect.top) / Math.max(rect.height, 1) - 0.5) * 2;
  cubeAngle.y = Math.round(nx * 68);
  cubeAngle.x = Math.round(-ny * 48);
}

// Image-bed interactive pipeline
const PIPELINE_STEPS = [
  { id: "paste", label: "01 粘贴", detail: "Typora / 剪贴板捕获原图，准备进入上传链路" },
  { id: "cli", label: "02 Upload CLI", detail: "本地 upload-cli 校验格式并直连自托管 API" },
  { id: "api", label: "03 Hono + SQLite", detail: "服务落盘去重并写入 SQLite 索引元数据" },
  { id: "cdn", label: "04 CDN 返回", detail: "秒级返回稳定外链，自动回填 Markdown 正文" },
] as const;
const activePipelineId = ref<(typeof PIPELINE_STEPS)[number]["id"]>("paste");
const activePipeline = computed(
  () => PIPELINE_STEPS.find((s) => s.id === activePipelineId.value) ?? PIPELINE_STEPS[0],
);

// JUFE-OFFER interactive tracks
const JUFE_TRACKS = [
  { id: "career", label: "实习校招", items: ["秋招/春招时间线", "简历模板与面经", "内推信息汇总"] },
  { id: "code", label: "编程路线", items: ["前端 / 后端进阶", "算法与数据结构", "开源项目实战"] },
  { id: "contest", label: "学科竞赛", items: ["ICPC / 蓝桥杯", "数学建模资料", "备赛题单归档"] },
  { id: "campus", label: "校内入口", items: ["教务与常用门户", "课程笔记索引", "校园实用工具"] },
] as const;
const activeTrackId = ref<(typeof JUFE_TRACKS)[number]["id"]>("career");
const activeTrack = computed(
  () => JUFE_TRACKS.find((t) => t.id === activeTrackId.value) ?? JUFE_TRACKS[0],
);

// Woodfish-Theme interactive multi-host OKLCH gradient & effects preview
const THEME_PRESETS = [
  {
    id: "woodfish-dark",
    label: "Woodfish Dark",
    host: "VS Code / Cursor / Codex",
    bg: "#121520",
    kw: "linear-gradient(45deg, #c792ea, #82aaff)",
    fn: "linear-gradient(45deg, #82aaff, #64ffda)",
    str: "linear-gradient(45deg, #ffd36a, #ff8f70)",
    glow: "0 0 18px rgba(130, 170, 255, 0.28)",
  },
  {
    id: "woodfish-dracula",
    label: "Woodfish Dracula",
    host: "JetBrains / Neovim / dsh",
    bg: "#191a26",
    kw: "linear-gradient(45deg, #ff79c6, #bd93f9)",
    fn: "linear-gradient(45deg, #50fa7b, #8be9fd)",
    str: "linear-gradient(45deg, #f1fa8c, #ffb86c)",
    glow: "0 0 18px rgba(189, 147, 249, 0.3)",
  },
] as const;
const activePresetId = ref<(typeof THEME_PRESETS)[number]["id"]>("woodfish-dark");
const activePreset = computed(
  () => THEME_PRESETS.find((p) => p.id === activePresetId.value) ?? THEME_PRESETS[0],
);
const themeEffects = reactive({
  gradient: true,
  squircle: true,
  frost: true,
});

// WoodFishNest spatial routes
const SITE_SPACES = [
  { id: "home", label: "Home", desc: "3D 几何与星空卡片" },
  { id: "blog", label: "Blog", desc: "静态知识库与笔记" },
  { id: "author", label: "Author", desc: "四屏叙事与物理胶囊" },
  { id: "friend", label: "Friend", desc: "邻居星球友链" },
] as const;

function jumpSpace(name: string) {
  void router?.push({ name });
}

function handleThemeClick(event: MouseEvent) {
  toggleThemeAt(event.clientX, event.clientY);
}

watch(
  () => props.slug,
  () => {
    cubeAngle.x = -22;
    cubeAngle.y = 34;
  },
);
</script>

<template>
  <section class="showcase" :data-showcase-slug="props.slug" aria-label="项目交互预览">
    <!-- FileTomb interactive safe recycle & TTL demo -->
    <div v-if="props.slug === 'filetomb'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">SAFE RECYCLE &amp; TTL SANDBOX</span>
        <div class="showcase__meta">
          <span>墓碑中 {{ buriedCount }} / {{ tombItems.length }}</span>
          <button
            v-if="buriedCount > 0"
            type="button"
            class="showcase__mini-btn"
            @click="restoreAllTomb"
          >
            全部还原
          </button>
        </div>
      </div>
      <div class="tomb-list">
        <div
          v-for="item in tombItems"
          :key="item.id"
          class="tomb-row"
          :class="{ 'is-buried': item.buried }"
        >
          <div class="tomb-row__info">
            <code class="tomb-row__path">{{ item.path }}</code>
            <span class="tomb-row__badge">
              {{ item.buried ? `已归档 · ${item.ttl}` : `工作区 · ${item.ttl}` }}
            </span>
          </div>
          <button type="button" class="showcase__action" @click="toggleBury(item)">
            {{ item.buried ? "一键恢复" : "安全删除" }}
          </button>
        </div>
      </div>
    </div>

    <!-- WoodFishNest spatial console -->
    <div v-else-if="props.slug === 'blog'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">SPATIAL TOPOLOGY · {{ theme === "day" ? "MÖBIUS" : "HYPERCUBE" }}</span>
        <button type="button" class="showcase__mini-btn" @click="handleThemeClick">
          切换为{{ theme === "day" ? "夜幕超立方体" : "昼间莫比乌斯带" }}
        </button>
      </div>
      <div class="space-grid">
        <button
          v-for="space in SITE_SPACES"
          :key="space.id"
          type="button"
          class="space-card"
          @click="jumpSpace(space.id)"
        >
          <strong>{{ space.label }}</strong>
          <span>{{ space.desc }}</span>
        </button>
      </div>
    </div>

    <!-- Woodfish-Theme interactive OKLCH gradient & effects preview -->
    <div v-else-if="props.slug === 'woodfish-theme'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">OKLCH GRADIENT &amp; EFFECTS SANDBOX</span>
        <div class="showcase__pills">
          <button
            v-for="preset in THEME_PRESETS"
            :key="preset.id"
            type="button"
            class="showcase__pill"
            :class="{ 'is-active': activePresetId === preset.id }"
            @click="activePresetId = preset.id"
          >
            {{ preset.label }}
          </button>
        </div>
      </div>
      <div
        class="theme-code"
        :class="{
          'theme-code--squircle': themeEffects.squircle,
          'theme-code--frost': themeEffects.frost,
        }"
        :style="{
          background: activePreset.bg,
          boxShadow: themeEffects.frost ? activePreset.glow : 'none',
        }"
      >
        <div class="theme-code__bar">
          <span>{{ activePreset.host }}</span>
          <div class="showcase__pills">
            <button
              type="button"
              class="theme-code__toggle"
              :class="{ 'is-on': themeEffects.gradient }"
              @click="themeEffects.gradient = !themeEffects.gradient"
            >
              OKLCH 渐变
            </button>
            <button
              type="button"
              class="theme-code__toggle"
              :class="{ 'is-on': themeEffects.squircle }"
              @click="themeEffects.squircle = !themeEffects.squircle"
            >
              Squircle 圆角
            </button>
            <button
              type="button"
              class="theme-code__toggle"
              :class="{ 'is-on': themeEffects.frost }"
              @click="themeEffects.frost = !themeEffects.frost"
            >
              毛玻璃微光
            </button>
          </div>
        </div>
        <pre class="theme-code__body"><code><span :class="{ 'tok-grad': themeEffects.gradient }" :style="{ '--tok-grad': activePreset.kw }">export function</span> <span :class="{ 'tok-grad': themeEffects.gradient }" :style="{ '--tok-grad': activePreset.fn }">applyTheme</span>(host: Host) &#123;
  <span :class="{ 'tok-grad': themeEffects.gradient }" :style="{ '--tok-grad': activePreset.kw }">return</span> <span :class="{ 'tok-grad': themeEffects.gradient }" :style="{ '--tok-grad': activePreset.str }">"oklch + squircle + rainbow-caret"</span>;
&#125;<span class="theme-code__caret" aria-hidden="true" /></code></pre>
      </div>
    </div>

    <!-- WeatherDemo monochrome workbench -->
    <div v-else-if="props.slug === 'weather'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">MONOCHROME FORECAST PREVIEW</span>
        <div class="showcase__pills">
          <button
            v-for="city in WEATHER_CITIES"
            :key="city.id"
            type="button"
            class="showcase__pill"
            :class="{ 'is-active': activeCityId === city.id }"
            @click="activeCityId = city.id"
          >
            {{ city.name }}
          </button>
        </div>
      </div>
      <div class="weather-stage">
        <div class="weather-stage__main">
          <strong>{{ activeCity.temp }}</strong>
          <span>{{ activeCity.name }} · {{ activeCity.cond }}</span>
        </div>
        <div class="weather-stage__metrics">
          <span>湿度 {{ activeCity.humidity }}</span>
          <span>风速 {{ activeCity.wind }}</span>
        </div>
      </div>
    </div>

    <!-- Pretext interactive 3D wireframe cube -->
    <div v-else-if="props.slug === 'pretext'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">INTERACTIVE SPATIAL WIREFRAME</span>
        <span class="showcase__meta">X {{ cubeAngle.x }}° · Y {{ cubeAngle.y }}°</span>
      </div>
      <div class="cube-stage" @pointermove="handleCubePointer">
        <div
          class="cube-wire"
          :style="{ transform: `rotateX(${cubeAngle.x}deg) rotateY(${cubeAngle.y}deg)` }"
        >
          <span class="cube-face cube-face--front">PRETEXT</span>
          <span class="cube-face cube-face--back">SPACE</span>
          <span class="cube-face cube-face--right" />
          <span class="cube-face cube-face--left" />
          <span class="cube-face cube-face--top" />
          <span class="cube-face cube-face--bottom" />
        </div>
      </div>
    </div>

    <!-- Image-bed upload pipeline -->
    <div v-else-if="props.slug === 'image-bed'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">MEDIA UPLOAD PIPELINE</span>
        <span class="showcase__meta">img.woodfish.site</span>
      </div>
      <div class="pipeline-steps">
        <button
          v-for="step in PIPELINE_STEPS"
          :key="step.id"
          type="button"
          class="showcase__pill"
          :class="{ 'is-active': activePipelineId === step.id }"
          @click="activePipelineId = step.id"
        >
          {{ step.label }}
        </button>
      </div>
      <p class="showcase__caption">{{ activePipeline.detail }}</p>
    </div>

    <!-- JUFE-OFFER resource preview -->
    <div v-else-if="props.slug === 'jufe-offer'" class="showcase__box">
      <div class="showcase__head">
        <span class="showcase__kicker">COMMUNITY TRACKS</span>
        <div class="showcase__pills">
          <button
            v-for="track in JUFE_TRACKS"
            :key="track.id"
            type="button"
            class="showcase__pill"
            :class="{ 'is-active': activeTrackId === track.id }"
            @click="activeTrackId = track.id"
          >
            {{ track.label }}
          </button>
        </div>
      </div>
      <div class="track-list">
        <span v-for="entry in activeTrack.items" :key="entry" class="track-chip">{{ entry }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.showcase {
  margin-top: 0.85rem;
}

.showcase__box {
  border: 1px solid var(--border-subtle);
  border-radius: 12px;
  padding: 0.72rem 0.88rem;
  background: color-mix(in srgb, var(--surface-soft) 90%, transparent);
}

.showcase__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.55rem;
}

.showcase__kicker {
  font-size: 0.66rem;
  letter-spacing: 0.16em;
  color: var(--accent);
}

.showcase__meta {
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.72rem;
  color: var(--stage-hint);
}

.showcase__pills,
.pipeline-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.showcase__pill,
.showcase__mini-btn,
.showcase__action {
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  padding: 0.24rem 0.65rem;
  background: transparent;
  color: var(--stage-hint-strong);
  font-size: 0.72rem;
  cursor: pointer;
  transition:
    border-color 150ms ease,
    background-color 150ms ease,
    color 150ms ease;
}

.showcase__pill:hover,
.showcase__mini-btn:hover,
.showcase__action:hover {
  border-color: var(--accent);
  color: var(--stage-fg);
}

.showcase__pill.is-active {
  border-color: var(--accent);
  background: var(--accent);
  color: var(--stage-bg);
}

.tomb-list {
  display: grid;
  gap: 0.36rem;
}

.tomb-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 0.38rem 0.65rem;
  background: color-mix(in srgb, var(--stage-bg) 45%, transparent);
  transition:
    opacity 180ms ease,
    border-color 180ms ease;
}

.tomb-row.is-buried {
  border-style: dashed;
  opacity: 0.78;
}

.tomb-row__info {
  min-width: 0;
  display: grid;
  gap: 0.14rem;
}

.tomb-row__path {
  font-size: 0.76rem;
  color: var(--stage-fg);
  overflow-wrap: anywhere;
}

.tomb-row.is-buried .tomb-row__path {
  text-decoration: line-through;
  color: var(--stage-hint);
}

.tomb-row__badge {
  font-size: 0.68rem;
  color: var(--stage-hint);
}

.space-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.45rem;
}

.space-card {
  display: grid;
  gap: 0.15rem;
  text-align: left;
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 0.55rem 0.7rem;
  background: transparent;
  color: var(--stage-fg);
  cursor: pointer;
  transition: border-color 150ms ease;
}

.space-card:hover {
  border-color: var(--accent);
}

.space-card strong {
  font-size: 0.78rem;
  letter-spacing: 0.08em;
}

.space-card span {
  font-size: 0.7rem;
  color: var(--stage-hint);
}

.weather-stage {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.25rem 0.15rem;
}

.weather-stage__main {
  display: flex;
  align-items: baseline;
  gap: 0.65rem;
}

.weather-stage__main strong {
  font-size: 1.75rem;
  font-weight: 300;
  line-height: 1;
}

.weather-stage__main span,
.weather-stage__metrics {
  font-size: 0.76rem;
  color: var(--stage-hint);
}

.weather-stage__metrics {
  display: flex;
  gap: 0.85rem;
}

.cube-stage {
  display: grid;
  place-items: center;
  height: 6.2rem;
  perspective: 360px;
  cursor: crosshair;
}

.cube-wire {
  position: relative;
  width: 58px;
  height: 58px;
  transform-style: preserve-3d;
  transition: transform 90ms linear;
}

.cube-face {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--accent) 68%, transparent);
  background: color-mix(in srgb, var(--accent) 8%, transparent);
  font-size: 0.55rem;
  letter-spacing: 0.12em;
  color: var(--stage-fg);
}

.cube-face--front {
  transform: translateZ(29px);
}
.cube-face--back {
  transform: rotateY(180deg) translateZ(29px);
}
.cube-face--right {
  transform: rotateY(90deg) translateZ(29px);
}
.cube-face--left {
  transform: rotateY(-90deg) translateZ(29px);
}
.cube-face--top {
  transform: rotateX(90deg) translateZ(29px);
}
.cube-face--bottom {
  transform: rotateX(-90deg) translateZ(29px);
}

.showcase__caption {
  margin: 0.7rem 0 0;
  font-size: 0.78rem;
  line-height: 1.6;
  color: var(--stage-hint-strong);
}

.track-list {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.track-chip {
  border: 1px solid var(--border-subtle);
  border-radius: 8px;
  padding: 0.35rem 0.7rem;
  font-size: 0.75rem;
  color: var(--stage-hint-strong);
}

.theme-code {
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 6px;
  padding: 0.65rem 0.8rem;
  color: #e6ecff;
  transition:
    border-radius 180ms ease,
    box-shadow 180ms ease,
    background-color 180ms ease;
}

.theme-code--squircle {
  border-radius: 16px;
}

.theme-code__bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.4rem;
  padding-bottom: 0.45rem;
  margin-bottom: 0.45rem;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  font-size: 0.68rem;
  color: rgba(230, 236, 255, 0.68);
}

.theme-code__toggle {
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 999px;
  padding: 0.14rem 0.5rem;
  background: transparent;
  color: rgba(230, 236, 255, 0.65);
  font-size: 0.64rem;
  cursor: pointer;
}

.theme-code__toggle.is-on {
  border-color: rgba(138, 178, 255, 0.65);
  background: rgba(138, 178, 255, 0.16);
  color: #f4f7ff;
}

.theme-code__body {
  margin: 0;
  font-size: 0.75rem;
  line-height: 1.65;
  overflow-x: auto;
}

.tok-grad {
  background: var(--tok-grad);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

.theme-code__caret {
  display: inline-block;
  width: 5px;
  height: 0.95em;
  margin-left: 2px;
  vertical-align: -2px;
  border-radius: 2px;
  background: linear-gradient(180deg, #82aaff, #64ffda, #ffd36a);
}
</style>
