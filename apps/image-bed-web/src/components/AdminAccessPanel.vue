<script setup lang="ts">
import type {
  AuditLogRecord,
  InviteRecord,
  TokenRecord,
  TokenScope,
  UserRecord,
} from "@woodfish-nest/shared";
import type { TabId } from "../composables/useImageBed";
import { formatDate } from "../utils/imageBed";

defineProps<{
  auditCursor: string | null;
  auditLoading: boolean;
  auditLogs: AuditLogRecord[];
  inviteExpiresAt: string;
  inviteMaxUses: number;
  invites: InviteRecord[];
  lastInviteCode: string;
  lastRawToken: string;
  mode: Extract<TabId, "tokens" | "invites" | "users" | "audit">;
  selectableScopes: TokenScope[];
  tokenForm: { name: string; expiresAt: string; scopes: Set<TokenScope> };
  tokens: TokenRecord[];
  users: UserRecord[];
}>();

const emit = defineEmits<{
  copy: [text: string];
  createInvite: [];
  createToken: [];
  disableInvite: [id: string];
  disableUser: [id: string];
  loadMoreAudit: [];
  reloadAudit: [];
  revokeToken: [id: string];
  "update:inviteExpiresAt": [val: string];
  "update:inviteMaxUses": [val: number];
}>();

function toggleScope(set: Set<TokenScope>, scope: TokenScope) {
  if (set.has(scope)) set.delete(scope);
  else set.add(scope);
}
</script>

<template>
  <section v-if="mode === 'tokens'" class="panel">
    <div class="panel__head">
      <h2>访问令牌</h2>
      <span class="badge">{{ tokens.length }} 个令牌</span>
    </div>
    <form class="toolbar" @submit.prevent="emit('createToken')">
      <input
        v-model="tokenForm.name"
        type="text"
        placeholder="令牌名称（如 typora-upload）"
        style="max-width: 240px"
      />
      <input v-model="tokenForm.expiresAt" type="datetime-local" style="max-width: 220px" />
      <button class="primary" type="submit">创建令牌</button>
    </form>
    <div class="toolbar">
      <button
        v-for="scope in selectableScopes"
        :key="scope"
        class="chip"
        :class="{ active: tokenForm.scopes.has(scope) }"
        type="button"
        @click="toggleScope(tokenForm.scopes, scope)"
      >
        {{ scope }}
      </button>
    </div>
    <div v-if="lastRawToken" class="secret-box">
      <strong>新令牌（仅显示一次）</strong>
      <code>{{ lastRawToken }}</code>
      <button type="button" @click="emit('copy', lastRawToken)">复制</button>
    </div>
    <ul v-if="tokens.length > 0" class="record-list">
      <li v-for="entry in tokens" :key="entry.id" class="record-item">
        <div>
          <strong>{{ entry.name }}</strong>
          <div class="photo-card__meta">
            <span>{{ entry.scopes.join(" · ") }}</span>
            <span>最近使用 {{ formatDate(entry.lastUsedAt) }}</span>
            <span>过期 {{ formatDate(entry.expiresAt) }}</span>
          </div>
        </div>
        <button
          class="danger"
          :disabled="!!entry.revokedAt"
          type="button"
          @click="emit('revokeToken', entry.id)"
        >
          {{ entry.revokedAt ? "已撤销" : "撤销" }}
        </button>
      </li>
    </ul>
    <div v-else class="empty">暂无访问令牌</div>
  </section>

  <section v-else-if="mode === 'invites'" class="panel">
    <div class="panel__head">
      <h2>邀请码管理</h2>
      <span class="badge">{{ invites.length }} 条记录</span>
    </div>
    <form class="toolbar" @submit.prevent="emit('createInvite')">
      <input
        :value="inviteMaxUses"
        type="number"
        min="1"
        placeholder="可用次数"
        style="max-width: 140px"
        @input="emit('update:inviteMaxUses', Number(($event.target as HTMLInputElement).value))"
      />
      <input
        :value="inviteExpiresAt"
        type="datetime-local"
        style="max-width: 220px"
        @input="emit('update:inviteExpiresAt', ($event.target as HTMLInputElement).value)"
      />
      <button class="primary" type="submit">创建邀请码</button>
    </form>
    <div v-if="lastInviteCode" class="secret-box">
      <strong>新邀请码（仅显示一次）</strong>
      <code>{{ lastInviteCode }}</code>
      <button type="button" @click="emit('copy', lastInviteCode)">复制</button>
    </div>
    <ul v-if="invites.length > 0" class="record-list">
      <li v-for="inv in invites" :key="inv.id" class="record-item">
        <div>
          <strong>{{ inv.id }}</strong>
          <div class="photo-card__meta">
            <span>已用 {{ inv.usedCount }}/{{ inv.maxUses }}</span>
            <span>过期 {{ formatDate(inv.expiresAt) }}</span>
          </div>
        </div>
        <button
          class="danger"
          :disabled="!!inv.disabledAt"
          type="button"
          @click="emit('disableInvite', inv.id)"
        >
          {{ inv.disabledAt ? "已禁用" : "禁用" }}
        </button>
      </li>
    </ul>
    <div v-else class="empty">暂无邀请码</div>
  </section>

  <section v-else-if="mode === 'users'" class="panel">
    <div class="panel__head">
      <h2>用户管理</h2>
      <span class="badge">{{ users.length }} 位用户</span>
    </div>
    <ul v-if="users.length > 0" class="record-list">
      <li v-for="user in users" :key="user.id" class="record-item">
        <div>
          <strong>{{ user.displayName }}</strong>
          <span class="badge" style="margin-left: 8px">{{ user.role }}</span>
          <div class="photo-card__meta">
            <span>{{ user.email || user.id }}</span>
            <span>{{ user.tokenCount }} 令牌 · {{ user.imageCount }} 图片</span>
            <span>创建于 {{ formatDate(user.createdAt) }}</span>
          </div>
        </div>
        <button
          class="danger"
          :disabled="!!user.disabledAt || user.role === 'admin'"
          type="button"
          @click="emit('disableUser', user.id)"
        >
          {{ user.disabledAt ? "已禁用" : "禁用" }}
        </button>
      </li>
    </ul>
    <div v-else class="empty">暂无用户</div>
  </section>

  <section v-else class="panel">
    <div class="panel__head">
      <h2>审计日志</h2>
      <div class="toolbar">
        <button type="button" @click="emit('reloadAudit')">刷新</button>
        <button
          :disabled="!auditCursor || auditLoading"
          type="button"
          @click="emit('loadMoreAudit')"
        >
          {{ auditLoading ? "加载中..." : "加载更多" }}
        </button>
      </div>
    </div>
    <ol v-if="auditLogs.length > 0" class="record-list">
      <li v-for="entry in auditLogs" :key="entry.id" class="record-item">
        <div>
          <strong>{{ entry.action }}</strong>
          <div class="photo-card__meta">
            <span>{{ entry.targetType }} · {{ entry.targetId }}</span>
            <span>操作者 {{ entry.actorUserId || "系统" }}</span>
            <span>IP {{ entry.ip || "-" }}</span>
          </div>
        </div>
        <span class="badge">{{ formatDate(entry.createdAt) }}</span>
      </li>
    </ol>
    <div v-else class="empty">暂无审计记录</div>
  </section>
</template>
