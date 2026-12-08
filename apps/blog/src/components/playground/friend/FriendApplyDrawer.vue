<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, shallowRef } from "vue";
import { buildFriendLinkIssueUrl, validateFriendLinkInput } from "@/utils/friend-link-issue";
import {
  buildSiteExchangeSnippet,
  SITE_EXCHANGE_FIELDS,
} from "./friend-playground-model";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const activeTab = shallowRef<"info" | "apply">("info");
const copiedKey = shallowRef<string>("");
const snippetFormat = shallowRef<"yaml" | "json">("yaml");
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

const draft = reactive({
  siteName: "",
  siteUrl: "",
  friendPageUrl: "",
  avatarUrl: "",
  description: "",
  contact: "",
  reciprocalLinkConfirmed: false,
});

const snippet = computed(() => buildSiteExchangeSnippet(snippetFormat.value));

const validationMessage = computed(() => {
  const result = validateFriendLinkInput(draft);
  if (!draft.siteName.trim()) return "请填写站点名称。";
  if (!draft.siteUrl.trim()) return "请填写站点链接。";
  if (result.invalidFields.includes("siteUrl")) {
    return "站点链接需为公开可访问的 http:// 或 https:// 地址。";
  }
  if (!draft.friendPageUrl.trim()) return "请填写你的友链页地址。";
  if (result.invalidFields.includes("friendPageUrl")) {
    return "友链页链接需为公开可访问的 http:// 或 https:// 地址。";
  }
  if (draft.avatarUrl.trim() && result.invalidFields.includes("avatarUrl")) {
    return "头像链接需为公开可访问的 http:// 或 https:// 地址。";
  }
  if (!draft.description.trim()) return "请写一句简短介绍。";
  if (!draft.contact.trim()) return "请填写称呼或联系方式。";
  if (!draft.reciprocalLinkConfirmed) return "请先添加本站友链再勾选确认。";
  return "";
});

const issueUrl = computed(() => buildFriendLinkIssueUrl({ ...draft }));

async function copyText(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedKey.value = "";
    }, 1800);
  } catch {
    copiedKey.value = "";
  }
}

function submitApplication() {
  if (validationMessage.value) return;
  window.open(issueUrl.value, "_blank", "noopener,noreferrer");
}

function onKeydown(event: KeyboardEvent) {
  if (props.open && !event.isComposing && event.key === "Escape") {
    emit("close");
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeydown);
  if (copiedTimer) clearTimeout(copiedTimer);
});
</script>

<template>
  <Transition name="fp-drawer">
    <div
      v-if="props.open"
      class="fp-drawer"
      role="dialog"
      aria-modal="true"
      aria-label="友链交换与申请"
    >
      <button
        type="button"
        class="fp-drawer__backdrop"
        aria-label="关闭弹窗"
        @click="emit('close')"
      />
      <aside class="fp-drawer__panel">
        <header class="fp-drawer__head">
          <div>
            <p class="fp-drawer__eyebrow">EXCHANGE · 友链交换</p>
            <h2 class="fp-drawer__title">连接你的独立角落</h2>
          </div>
          <button
            type="button"
            class="fp-drawer__close"
            aria-label="关闭"
            @click="emit('close')"
          >
            关闭
          </button>
        </header>

        <div class="fp-drawer__tabs" role="tablist" aria-label="交换面板切换">
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'info'"
            :class="{ 'is-active': activeTab === 'info' }"
            @click="activeTab = 'info'"
          >
            本站信息
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="activeTab === 'apply'"
            :class="{ 'is-active': activeTab === 'apply' }"
            @click="activeTab = 'apply'"
          >
            投递站点
          </button>
        </div>

        <div v-if="activeTab === 'info'" class="fp-drawer__body">
          <p class="fp-drawer__intro">
            先将本站加入你的友链页，随后切换到「投递站点」一键生成 GitHub Issue 草稿。
          </p>

          <dl class="fp-drawer__kv">
            <div v-for="field in SITE_EXCHANGE_FIELDS" :key="field.key" class="fp-drawer__kv-row">
              <dt>{{ field.label }}</dt>
              <dd>
                <span>{{ field.value }}</span>
                <button
                  type="button"
                  class="fp-drawer__copy-mini"
                  @click="copyText(field.key, field.value)"
                >
                  {{ copiedKey === field.key ? "已复制" : "复制" }}
                </button>
              </dd>
            </div>
          </dl>

          <div class="fp-drawer__snippet-box">
            <div class="fp-drawer__snippet-head">
              <div class="fp-drawer__format-switch">
                <button
                  type="button"
                  :class="{ 'is-active': snippetFormat === 'yaml' }"
                  @click="snippetFormat = 'yaml'"
                >
                  YAML
                </button>
                <button
                  type="button"
                  :class="{ 'is-active': snippetFormat === 'json' }"
                  @click="snippetFormat = 'json'"
                >
                  JSON
                </button>
              </div>
              <button
                type="button"
                class="fp-drawer__copy-all"
                @click="copyText('snippet', snippet)"
              >
                {{ copiedKey === "snippet" ? "已复制片段" : "一键复制全部" }}
              </button>
            </div>
            <pre class="fp-drawer__code"><code>{{ snippet }}</code></pre>
          </div>
        </div>

        <form v-else class="fp-drawer__body fp-drawer__form" @submit.prevent="submitApplication">
          <label class="fp-drawer__field">
            <span>站点名称</span>
            <input v-model="draft.siteName" type="text" placeholder="你的博客名" />
          </label>
          <label class="fp-drawer__field">
            <span>站点链接</span>
            <input v-model="draft.siteUrl" type="url" placeholder="https://example.com" />
          </label>
          <label class="fp-drawer__field">
            <span>友链页链接</span>
            <input
              v-model="draft.friendPageUrl"
              type="url"
              placeholder="https://example.com/friends"
            />
          </label>
          <label class="fp-drawer__field">
            <span>头像链接（可选）</span>
            <input
              v-model="draft.avatarUrl"
              type="url"
              placeholder="https://example.com/avatar.webp"
            />
          </label>
          <label class="fp-drawer__field">
            <span>称呼或联系方式</span>
            <input v-model="draft.contact" type="text" placeholder="@yourhandle" />
          </label>
          <label class="fp-drawer__field">
            <span>简短介绍</span>
            <textarea
              v-model="draft.description"
              rows="3"
              placeholder="写一句网站主题或你想说的话。"
            />
          </label>

          <label class="fp-drawer__check">
            <input v-model="draft.reciprocalLinkConfirmed" type="checkbox" />
            <span>我已在自己的友链页加入 woodfish，且链接可直接访问。</span>
          </label>

          <p v-if="validationMessage" class="fp-drawer__hint">{{ validationMessage }}</p>

          <button
            type="submit"
            class="fp-drawer__submit"
            :disabled="Boolean(validationMessage)"
          >
            打开 GitHub 提交草稿 ↗
          </button>
        </form>
      </aside>
    </div>
  </Transition>
</template>

<style scoped>
.fp-drawer {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  justify-content: flex-end;
  pointer-events: auto;
}

.fp-drawer__backdrop {
  position: absolute;
  inset: 0;
  border: 0;
  background: rgba(4, 6, 14, 0.56);
  backdrop-filter: blur(8px);
  cursor: pointer;
}

.fp-drawer__panel {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: min(460px, 100vw);
  height: 100%;
  border-left: 1px solid var(--fp-border-strong);
  background: var(--fp-drawer-bg);
  backdrop-filter: blur(28px);
  box-shadow: -24px 0 80px rgba(0, 0, 0, 0.34);
  overflow-y: auto;
}

.fp-drawer__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 28px 28px 20px;
  border-bottom: 1px solid var(--fp-border);
}

.fp-drawer__eyebrow {
  margin: 0;
  font-size: 11px;
  letter-spacing: 0.18em;
  color: var(--accent);
}

.fp-drawer__title {
  margin: 8px 0 0;
  font-size: 22px;
  font-weight: 500;
  letter-spacing: -0.02em;
  color: var(--stage-fg);
}

.fp-drawer__close {
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: transparent;
  padding: 6px 14px;
  font-size: 12px;
  color: var(--stage-hint);
  cursor: pointer;
  transition:
    border-color 180ms ease,
    color 180ms ease;
}

.fp-drawer__close:hover {
  border-color: var(--fp-border-strong);
  color: var(--stage-fg);
}

.fp-drawer__tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin: 20px 28px 0;
  padding: 4px;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: var(--fp-surface-subtle);
}

.fp-drawer__tabs button {
  height: 36px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--stage-hint);
  font-size: 13px;
  cursor: pointer;
  transition:
    background 180ms ease,
    color 180ms ease;
}

.fp-drawer__tabs button.is-active {
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
}

.fp-drawer__body {
  padding: 22px 28px 36px;
}

.fp-drawer__intro {
  margin: 0 0 20px;
  font-size: 13px;
  line-height: 1.75;
  color: var(--stage-hint);
}

.fp-drawer__kv {
  margin: 0;
  border: 1px solid var(--fp-border);
  border-radius: 16px;
  overflow: hidden;
  background: var(--fp-surface-subtle);
}

.fp-drawer__kv-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 13px 16px;
  border-bottom: 1px solid var(--fp-border);
}

.fp-drawer__kv-row:last-child {
  border-bottom: 0;
}

.fp-drawer__kv-row dt {
  font-size: 12px;
  color: var(--stage-hint);
}

.fp-drawer__kv-row dd {
  margin: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.fp-drawer__kv-row dd span {
  font-size: 12.5px;
  color: var(--stage-fg);
  overflow-wrap: anywhere;
}

.fp-drawer__copy-mini {
  flex-shrink: 0;
  border: 1px solid var(--fp-border);
  border-radius: 999px;
  background: transparent;
  padding: 4px 10px;
  font-size: 11px;
  color: var(--stage-hint-strong);
  cursor: pointer;
  transition:
    border-color 160ms ease,
    color 160ms ease;
}

.fp-drawer__copy-mini:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.fp-drawer__snippet-box {
  margin-top: 18px;
  border: 1px solid var(--fp-border);
  border-radius: 16px;
  overflow: hidden;
  background: var(--fp-surface-subtle);
}

.fp-drawer__snippet-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  border-bottom: 1px solid var(--fp-border);
}

.fp-drawer__format-switch {
  display: inline-flex;
  gap: 4px;
}

.fp-drawer__format-switch button {
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  padding: 4px 9px;
  font-size: 11px;
  letter-spacing: 0.08em;
  color: var(--stage-hint);
  cursor: pointer;
}

.fp-drawer__format-switch button.is-active {
  border-color: var(--fp-border);
  background: var(--fp-surface);
  color: var(--stage-fg);
}

.fp-drawer__copy-all {
  border: 1px solid var(--fp-border-strong);
  border-radius: 999px;
  background: transparent;
  padding: 5px 12px;
  font-size: 11.5px;
  color: var(--stage-fg);
  cursor: pointer;
}

.fp-drawer__copy-all:hover {
  border-color: var(--accent);
  color: var(--accent);
}

.fp-drawer__code {
  margin: 0;
  padding: 14px 16px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--stage-hint-strong);
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-all;
}

.fp-drawer__form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.fp-drawer__field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.fp-drawer__field span {
  font-size: 12px;
  color: var(--stage-hint-strong);
}

.fp-drawer__field input,
.fp-drawer__field textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--fp-border);
  border-radius: 10px;
  background: var(--fp-surface-subtle);
  padding: 10px 12px;
  font-size: 13px;
  color: var(--stage-fg);
  outline: none;
  transition: border-color 160ms ease;
}

.fp-drawer__field input:focus,
.fp-drawer__field textarea:focus {
  border-color: var(--accent);
}

.fp-drawer__check {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--stage-hint);
}

.fp-drawer__check input {
  margin-top: 3px;
  accent-color: var(--accent);
}

.fp-drawer__hint {
  margin: 0;
  font-size: 12px;
  color: var(--fp-amber);
}

.fp-drawer__submit {
  height: 44px;
  border: 1px solid var(--fp-pill-active-bg);
  border-radius: 999px;
  background: var(--fp-pill-active-bg);
  color: var(--fp-pill-active-fg);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: opacity 180ms ease;
}

.fp-drawer__submit:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.fp-drawer-enter-active,
.fp-drawer-leave-active {
  transition: opacity 220ms ease;
}

.fp-drawer-enter-active .fp-drawer__panel,
.fp-drawer-leave-active .fp-drawer__panel {
  transition: transform 280ms cubic-bezier(0.22, 1, 0.36, 1);
}

.fp-drawer-enter-from,
.fp-drawer-leave-to {
  opacity: 0;
}

.fp-drawer-enter-from .fp-drawer__panel,
.fp-drawer-leave-to .fp-drawer__panel {
  transform: translateX(100%);
}

@media (prefers-reduced-motion: reduce) {
  .fp-drawer-enter-active,
  .fp-drawer-leave-active,
  .fp-drawer-enter-active .fp-drawer__panel,
  .fp-drawer-leave-active .fp-drawer__panel {
    transition: none;
  }
}
</style>
