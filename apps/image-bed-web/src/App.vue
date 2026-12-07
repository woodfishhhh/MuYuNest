<script setup lang="ts">
import AdminAccessPanel from "./components/AdminAccessPanel.vue";
import AuthModal from "./components/AuthModal.vue";
import GalleryView from "./components/GalleryView.vue";
import ImagesPanel from "./components/ImagesPanel.vue";
import UploadPanel from "./components/UploadPanel.vue";
import { useImageBed } from "./composables/useImageBed";

const bed = useImageBed();

function onGalleryTagChange(tag: string) {
  bed.galleryTag.value = tag;
  void bed.loadGallery(true);
}
</script>

<template>
  <main class="app-shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand__logo" aria-hidden="true">木</span>
        <div>
          <h1>木鱼图库</h1>
          <p>{{ bed.endpoint }}</p>
        </div>
      </div>

      <nav class="nav-pills" aria-label="视图切换">
        <button
          v-for="tab in bed.tabs.value"
          :key="tab.id"
          class="chip"
          :class="{ active: bed.activeTab.value === tab.id }"
          type="button"
          @click="bed.switchTab(tab.id)"
        >
          {{ tab.label }}
        </button>
      </nav>

      <div class="topbar__actions">
        <span v-if="bed.isAuthed.value" class="badge badge--accent">Ctrl+V 随时粘贴上传</span>
        <template v-if="bed.isAuthed.value && bed.me.value">
          <span class="badge">{{ bed.me.value.displayName }} ({{ bed.me.value.role }})</span>
          <button type="button" @click="bed.logout">退出</button>
        </template>
        <button v-else class="primary" type="button" @click="bed.authModalOpen.value = true">
          管理登录
        </button>
      </div>
    </header>

    <div v-if="bed.notice.value" class="banner banner--notice" role="status">
      <span>{{ bed.notice.value }}</span>
    </div>
    <div v-if="bed.globalError.value && !bed.authModalOpen.value" class="banner banner--error">
      <span>{{ bed.globalError.value }}</span>
      <button type="button" @click="bed.globalError.value = ''">关闭</button>
    </div>

    <GalleryView
      v-if="bed.activeTab.value === 'gallery'"
      :items="bed.galleryItems.value"
      :loading="bed.galleryLoading.value"
      :next-cursor="bed.galleryCursor.value"
      :selected-tag="bed.galleryTag.value"
      @copy="bed.copyText"
      @load-more="bed.loadGallery(false)"
      @reload="bed.loadGallery(true)"
      @update:selected-tag="onGalleryTagChange"
    />

    <UploadPanel
      v-else-if="bed.activeTab.value === 'upload'"
      :options="bed.uploadOpts"
      :queue="bed.uploadQueue.value"
      @copy="bed.copyText"
      @retry="bed.retryUpload"
      @upload-files="bed.uploadFiles"
    />

    <ImagesPanel
      v-else-if="bed.activeTab.value === 'images'"
      :deleting-ids="bed.deletingIds.value"
      :images="bed.images.value"
      :is-admin="bed.isAdmin.value"
      :loading="bed.imageLoading.value"
      :next-cursor="bed.imageCursor.value"
      @copy="bed.copyText"
      @delete="bed.deleteImage"
      @load-more="bed.loadImages(false)"
      @reload="bed.loadImages(true)"
      @update="bed.updateImage"
    />

    <AdminAccessPanel
      v-else
      :audit-cursor="bed.auditCursor.value"
      :audit-loading="bed.auditLoading.value"
      :audit-logs="bed.auditLogs.value"
      :invite-expires-at="bed.inviteExpiresAt.value"
      :invite-max-uses="bed.inviteMaxUses.value"
      :invites="bed.invites.value"
      :last-invite-code="bed.lastInviteCode.value"
      :last-raw-token="bed.lastRawToken.value"
      :mode="bed.activeTab.value"
      :selectable-scopes="bed.selectableScopes"
      :token-form="bed.tokenForm"
      :tokens="bed.tokens.value"
      :users="bed.users.value"
      @copy="bed.copyText"
      @create-invite="bed.createInvite"
      @create-token="bed.createToken"
      @disable-invite="bed.disableInvite"
      @disable-user="bed.disableUser"
      @load-more-audit="bed.loadAuditLogs(false)"
      @reload-audit="bed.loadAuditLogs(true)"
      @revoke-token="bed.revokeToken"
      @update:invite-expires-at="(v) => (bed.inviteExpiresAt.value = v)"
      @update:invite-max-uses="(v) => (bed.inviteMaxUses.value = v)"
    />

    <AuthModal
      v-if="bed.authModalOpen.value"
      v-model:token-draft="bed.tokenDraft.value"
      :busy="bed.busy.value"
      :error="bed.globalError.value"
      :register-form="bed.registerForm"
      @close="bed.authModalOpen.value = false"
      @login="bed.loginWithToken"
      @register="bed.registerWithInvite"
    />
  </main>
</template>
