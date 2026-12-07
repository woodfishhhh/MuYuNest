<script setup lang="ts">
import { shallowRef } from "vue";

defineProps<{
  busy: boolean;
  error: string;
  registerForm: { displayName: string; email: string; inviteCode: string };
}>();

const emit = defineEmits<{
  close: [];
  login: [];
  register: [];
}>();

const tokenDraft = defineModel<string>("tokenDraft", { required: true });
const mode = shallowRef<"token" | "invite">("token");
</script>

<template>
  <div class="modal-backdrop" role="dialog" aria-modal="true" @click.self="emit('close')">
    <div class="modal-card">
      <div class="panel__head">
        <div>
          <h2 style="margin: 0; font-size: 18px">管理鉴权</h2>
          <p class="panel__sub">仅管理员与受邀成员可解锁上传与删除权限</p>
        </div>
        <button type="button" @click="emit('close')">关闭</button>
      </div>

      <div class="toolbar">
        <button
          class="chip"
          :class="{ active: mode === 'token' }"
          type="button"
          @click="mode = 'token'"
        >
          令牌登录
        </button>
        <button
          class="chip"
          :class="{ active: mode === 'invite' }"
          type="button"
          @click="mode = 'invite'"
        >
          邀请码注册
        </button>
      </div>

      <form v-if="mode === 'token'" class="auth-form" @submit.prevent="emit('login')">
        <label>
          Bearer 访问令牌
          <input v-model="tokenDraft" type="password" autocomplete="off" placeholder="muyu_xxx" />
        </label>
        <button class="primary" :disabled="busy || !tokenDraft.trim()" type="submit">
          {{ busy ? "验证中..." : "登录工作台" }}
        </button>
      </form>

      <form v-else class="auth-form" @submit.prevent="emit('register')">
        <label>
          显示名称
          <input v-model="registerForm.displayName" type="text" placeholder="woodfish" />
        </label>
        <label>
          邮箱（选填）
          <input v-model="registerForm.email" type="email" placeholder="name@example.com" />
        </label>
        <label>
          邀请码
          <input
            v-model="registerForm.inviteCode"
            type="text"
            autocomplete="off"
            placeholder="muyi_xxx"
          />
        </label>
        <button
          class="primary"
          :disabled="busy || !registerForm.displayName.trim() || !registerForm.inviteCode.trim()"
          type="submit"
        >
          {{ busy ? "注册中..." : "注册并登录" }}
        </button>
      </form>

      <p v-if="error" class="banner banner--error" style="margin: 0">{{ error }}</p>
      <p class="panel__sub" style="margin: 0">
        令牌仅存储于当前浏览器 localStorage，公开画廊绝不暴露任何凭证。
      </p>
    </div>
  </div>
</template>

<style scoped>
.auth-form {
  display: grid;
  gap: 12px;
}

.auth-form label {
  display: grid;
  gap: 6px;
  color: var(--muted);
  font-size: 12px;
}
</style>
