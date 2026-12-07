import { computed, onBeforeUnmount, onMounted, reactive, shallowRef } from "vue";
import type {
  AuditLogRecord,
  CreateInviteResponse,
  CreateTokenResponse,
  ImageRecord,
  InviteRecord,
  ListAuditLogsResponse,
  ListImagesResponse,
  ListInvitesResponse,
  ListPublicGalleryResponse,
  ListTokensResponse,
  ListUsersResponse,
  MeResponse,
  PublicGalleryItem,
  RegisterResponse,
  TokenRecord,
  TokenScope,
  UpdateImageRequest,
  UploadImageResponse,
  UploadPrecheckResponse,
  UserRecord,
} from "@woodfish-nest/shared";
import { buildHtmlSnippet, computeSha256Hex, formatError } from "../utils/imageBed";

export type TabId = "gallery" | "upload" | "images" | "tokens" | "invites" | "users" | "audit";

export interface UploadQueueItem {
  id: string;
  name: string;
  originalBytes: number;
  webpBytes?: number | null;
  file?: File;
  status: "pending" | "hashing" | "uploading" | "done" | "failed";
  instant?: boolean;
  url?: string;
  markdown?: string;
  html?: string;
  originalUrl?: string;
  thumbnailUrl?: string | null;
  error?: string;
}

const STORAGE_KEY = "muyu.admin.token";
const SCOPES: TokenScope[] = [
  "upload",
  "images:read",
  "images:delete",
  "tokens:manage",
  "invites:manage",
  "admin",
];

function createFeed<T>(
  fetcher: (cursor: string | null) => Promise<{ items: T[]; nextCursor: string | null }>,
) {
  const items = shallowRef<T[]>([]);
  const cursor = shallowRef<string | null>(null);
  const loading = shallowRef(false);
  async function load(reset = true) {
    if (loading.value) return;
    loading.value = true;
    try {
      const data = await fetcher(reset ? null : cursor.value);
      cursor.value = data.nextCursor;
      items.value = reset ? data.items : [...items.value, ...data.items];
    } finally {
      loading.value = false;
    }
  }
  return { items, cursor, loading, load };
}

export function useImageBed() {
  const configured = (import.meta.env.VITE_IMAGE_BED_API_BASE as string | undefined)?.replace(
    /\/$/,
    "",
  );
  const endpoint = configured || window.location.origin;

  const activeTab = shallowRef<TabId>("gallery");
  const authModalOpen = shallowRef(false);
  const token = shallowRef("");
  const tokenDraft = shallowRef("");
  const me = shallowRef<MeResponse | null>(null);
  const globalError = shallowRef("");
  const notice = shallowRef("");
  const busy = shallowRef(false);

  const registerForm = reactive({ displayName: "", email: "", inviteCode: "" });
  const uploadOpts = reactive({ isPublic: false, tagsText: "" });
  const galleryTag = shallowRef("");
  const uploadQueue = shallowRef<UploadQueueItem[]>([]);
  const deletingIds = shallowRef<Set<string>>(new Set());

  const tokens = shallowRef<TokenRecord[]>([]);
  const tokenForm = reactive({
    name: "",
    expiresAt: "",
    scopes: new Set<TokenScope>(["upload", "images:read", "images:delete"]),
  });
  const lastRawToken = shallowRef("");

  const invites = shallowRef<InviteRecord[]>([]);
  const inviteMaxUses = shallowRef(1);
  const inviteExpiresAt = shallowRef("");
  const lastInviteCode = shallowRef("");
  const users = shallowRef<UserRecord[]>([]);

  const isAuthed = computed(() => token.value.length > 0 && !!me.value);
  const canManageTokens = computed(() =>
    Boolean(me.value?.scopes?.includes("tokens:manage") || me.value?.scopes?.includes("admin")),
  );
  const isAdmin = computed(
    () => me.value?.role === "admin" && Boolean(me.value?.scopes?.includes("admin")),
  );
  const tabs = computed<Array<{ id: TabId; label: string }>>(() => {
    const base: Array<{ id: TabId; label: string }> = [{ id: "gallery", label: "精选画廊" }];
    if (!isAuthed.value) return base;
    base.push({ id: "upload", label: "极速上传" }, { id: "images", label: "图库管理" });
    if (canManageTokens.value) base.push({ id: "tokens", label: "访问令牌" });
    if (isAdmin.value) {
      base.push(
        { id: "invites", label: "邀请码" },
        { id: "users", label: "用户" },
        { id: "audit", label: "审计" },
      );
    }
    return base;
  });

  function flash(message: string) {
    notice.value = message;
    window.setTimeout(() => {
      if (notice.value === message) notice.value = "";
    }, 2400);
  }

  async function api<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
    const headers = new Headers(init.headers || {});
    if (!headers.has("content-type") && init.body && !(init.body instanceof FormData)) {
      headers.set("content-type", "application/json");
    }
    if (auth && token.value) headers.set("authorization", `Bearer ${token.value}`);
    const resp = await fetch(`${endpoint}${path}`, { ...init, headers });
    const text = await resp.text();
    let json: (T & { error?: { message?: string } }) | null = null;
    if (text) {
      try {
        json = JSON.parse(text) as T & { error?: { message?: string } };
      } catch {
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        throw new Error("服务返回了非 JSON 响应。");
      }
    }
    if (!resp.ok) {
      throw new Error(json?.error?.message || `HTTP ${resp.status}`);
    }
    return json as T;
  }

  const gallery = createFeed<PublicGalleryItem>((cursor) => {
    const qs = new URLSearchParams({ limit: "24" });
    if (cursor) qs.set("cursor", cursor);
    if (galleryTag.value) qs.set("tag", galleryTag.value);
    return api<ListPublicGalleryResponse>(`/api/gallery?${qs.toString()}`, {}, false);
  });

  const imagesFeed = createFeed<ImageRecord>((cursor) =>
    api<ListImagesResponse>(
      `/api/images?limit=24${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),
  );

  const auditFeed = createFeed<AuditLogRecord>((cursor) =>
    api<ListAuditLogsResponse>(
      `/api/audit-logs?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    ),
  );

  async function validateToken() {
    if (!token.value) {
      me.value = null;
      return false;
    }
    try {
      me.value = await api<MeResponse>("/api/me");
      globalError.value = "";
      return true;
    } catch (error) {
      me.value = null;
      globalError.value = `令牌无效: ${formatError(error)}`;
      return false;
    }
  }

  async function loginWithToken() {
    busy.value = true;
    const candidate = tokenDraft.value.trim();
    const previous = token.value;
    try {
      token.value = candidate;
      if (await validateToken()) {
        localStorage.setItem(STORAGE_KEY, candidate);
        authModalOpen.value = false;
        activeTab.value = "upload";
        syncHash("upload");
        flash("已登录管理工作台");
      } else {
        token.value = previous;
      }
    } finally {
      busy.value = false;
    }
  }

  async function registerWithInvite() {
    const displayName = registerForm.displayName.trim();
    const inviteCode = registerForm.inviteCode.trim();
    if (!displayName || !inviteCode) {
      globalError.value = "显示名称和邀请码为必填项。";
      return;
    }
    busy.value = true;
    try {
      const data = await api<RegisterResponse>(
        "/api/register",
        {
          method: "POST",
          body: JSON.stringify({
            displayName,
            email: registerForm.email.trim() || null,
            inviteCode,
          }),
        },
        false,
      );
      token.value = data.token;
      tokenDraft.value = data.token;
      me.value = data.user;
      localStorage.setItem(STORAGE_KEY, data.token);
      Object.assign(registerForm, { displayName: "", email: "", inviteCode: "" });
      globalError.value = "";
      authModalOpen.value = false;
      activeTab.value = "upload";
      syncHash("upload");
      flash("注册并登录成功");
    } catch (error) {
      globalError.value = formatError(error);
    } finally {
      busy.value = false;
    }
  }

  function logout() {
    token.value = "";
    tokenDraft.value = "";
    me.value = null;
    uploadQueue.value = [];
    imagesFeed.items.value = [];
    tokens.value = [];
    invites.value = [];
    users.value = [];
    auditFeed.items.value = [];
    localStorage.removeItem(STORAGE_KEY);
    activeTab.value = "gallery";
    syncHash("gallery");
    flash("已切换回公开只读画廊");
  }

  async function updateImage(id: string, patch: UpdateImageRequest) {
    try {
      const updated = await api<ImageRecord>(`/api/images/${id}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      imagesFeed.items.value = imagesFeed.items.value.map((item) =>
        item.id === id ? updated : item,
      );
      flash(updated.isPublic ? "已更新并同步至公开画廊" : "图片属性已更新");
      void gallery.load(true);
    } catch (error) {
      globalError.value = formatError(error);
    }
  }

  async function deleteImage(id: string, hard = false) {
    if (deletingIds.value.has(id)) return;
    deletingIds.value = new Set(deletingIds.value).add(id);
    try {
      await api(`/api/images/${id}${hard ? "?hard=true" : ""}`, { method: "DELETE" });
      imagesFeed.items.value = imagesFeed.items.value.filter((item) => item.id !== id);
      flash(hard ? "已永久删除并回收未引用文件" : "已软删除图片");
      void gallery.load(true);
    } catch (error) {
      globalError.value = formatError(error);
    } finally {
      const next = new Set(deletingIds.value);
      next.delete(id);
      deletingIds.value = next;
    }
  }

  async function uploadOne(item: UploadQueueItem) {
    if (!item.file) {
      item.status = "failed";
      item.error = "文件缺失";
      uploadQueue.value = [...uploadQueue.value];
      return;
    }
    const tags = uploadOpts.tagsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    item.status = "hashing";
    item.error = undefined;
    uploadQueue.value = [...uploadQueue.value];

    try {
      const hash = await computeSha256Hex(item.file);
      let result: UploadImageResponse | null = null;
      if (hash) {
        const pre = await api<UploadPrecheckResponse>("/api/upload/precheck", {
          method: "POST",
          body: JSON.stringify({
            hash,
            displayName: item.name,
            sizeBytes: item.originalBytes,
            source: "web",
            isPublic: uploadOpts.isPublic,
            tags,
          }),
        });
        if (pre.matched && pre.image) result = pre.image;
      }
      if (!result) {
        item.status = "uploading";
        uploadQueue.value = [...uploadQueue.value];
        const body = new FormData();
        body.set("file", item.file);
        body.set("source", "web");
        if (uploadOpts.isPublic) body.set("isPublic", "true");
        if (tags.length > 0) body.set("tags", tags.join(","));
        result = await api<UploadImageResponse>("/api/upload", { method: "POST", body });
      }
      Object.assign(item, {
        status: "done",
        instant: Boolean(result.instant),
        url: result.url,
        markdown: result.markdown,
        html: buildHtmlSnippet(result.displayName, result.url),
        originalUrl: result.originalUrl,
        thumbnailUrl: result.thumbnailUrl,
        webpBytes: result.webpSizeBytes ?? null,
      });
      flash(result.instant ? `⚡ 0ms 秒传完成：${item.name}` : `上传完成：${item.name}`);
    } catch (error) {
      item.status = "failed";
      item.error = formatError(error);
    } finally {
      uploadQueue.value = [...uploadQueue.value];
    }
  }

  async function uploadFiles(files: File[]) {
    if (!isAuthed.value) {
      authModalOpen.value = true;
      flash("请先登录后再上传图片");
      return;
    }
    const items: UploadQueueItem[] = files
      .filter((f) => f.size > 0)
      .map((file) => ({
        id: `${file.name}-${file.size}-${crypto.randomUUID()}`,
        name: file.name || `paste-${Date.now()}.png`,
        originalBytes: file.size,
        file,
        status: "pending",
      }));
    if (items.length === 0) return;
    globalError.value = "";
    uploadQueue.value = [...items, ...uploadQueue.value];

    let idx = 0;
    await Promise.all(
      Array.from({ length: Math.min(3, items.length) }, async () => {
        while (idx < items.length) await uploadOne(items[idx++]);
      }),
    );
    if (uploadOpts.isPublic) void gallery.load(true);
    if (activeTab.value === "images") void imagesFeed.load(true);
  }

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash("已复制到剪贴板");
    } catch (error) {
      globalError.value = `复制失败: ${formatError(error)}`;
    }
  };

  async function runAction(fn: () => Promise<void>) {
    try {
      globalError.value = "";
      await fn();
    } catch (error) {
      globalError.value = formatError(error);
    }
  }

  async function createToken() {
    const name = tokenForm.name.trim();
    const scopes = Array.from(tokenForm.scopes);
    if (!name || scopes.length === 0) {
      globalError.value = "令牌名称和权限范围为必填项。";
      return;
    }
    await runAction(async () => {
      const data = await api<CreateTokenResponse>("/api/tokens", {
        method: "POST",
        body: JSON.stringify({
          name,
          scopes,
          expiresAt: tokenForm.expiresAt ? new Date(tokenForm.expiresAt).toISOString() : null,
        }),
      });
      lastRawToken.value = data.token;
      tokenForm.name = "";
      tokenForm.expiresAt = "";
      flash("令牌已创建");
      tokens.value = (await api<ListTokensResponse>("/api/tokens")).items;
    });
  }

  const revokeToken = (id: string) =>
    runAction(async () => {
      await api(`/api/tokens/${id}/revoke`, { method: "POST" });
      flash("令牌已撤销");
      tokens.value = (await api<ListTokensResponse>("/api/tokens")).items;
    });

  async function createInvite() {
    const maxUses = Number(inviteMaxUses.value);
    if (!Number.isFinite(maxUses) || maxUses < 1) {
      globalError.value = "邀请码最大使用次数至少为 1。";
      return;
    }
    await runAction(async () => {
      const data = await api<CreateInviteResponse>("/api/invites", {
        method: "POST",
        body: JSON.stringify({
          maxUses,
          expiresAt: inviteExpiresAt.value ? new Date(inviteExpiresAt.value).toISOString() : null,
        }),
      });
      lastInviteCode.value = data.inviteCode;
      flash("邀请码已创建");
      invites.value = (await api<ListInvitesResponse>("/api/invites")).items;
    });
  }

  const disableInvite = (id: string) =>
    runAction(async () => {
      await api(`/api/invites/${id}/disable`, { method: "POST" });
      flash("邀请码已禁用");
      invites.value = (await api<ListInvitesResponse>("/api/invites")).items;
    });

  const disableUser = (id: string) => {
    if (!window.confirm(`确认禁用用户 ${id}？其名下令牌将被立即吊销。`)) return;
    return runAction(async () => {
      await api(`/api/users/${id}/disable`, { method: "POST" });
      flash("用户已禁用");
      users.value = (await api<ListUsersResponse>("/api/users")).items;
    });
  };

  async function refreshTab(tab: TabId = activeTab.value) {
    try {
      globalError.value = "";
      if (tab === "gallery") await gallery.load(true);
      else if (tab === "images") await imagesFeed.load(true);
      else if (tab === "tokens")
        tokens.value = (await api<ListTokensResponse>("/api/tokens")).items;
      else if (tab === "invites")
        invites.value = (await api<ListInvitesResponse>("/api/invites")).items;
      else if (tab === "users") users.value = (await api<ListUsersResponse>("/api/users")).items;
      else if (tab === "audit") await auditFeed.load(true);
    } catch (error) {
      globalError.value = formatError(error);
    }
  }

  function syncHash(tab: TabId) {
    if (window.location.hash !== `#/${tab}`) window.history.replaceState(null, "", `#/${tab}`);
  }

  async function switchTab(next: TabId) {
    if (!tabs.value.some((t) => t.id === next)) return;
    activeTab.value = next;
    syncHash(next);
    await refreshTab(next);
  }

  function isEditableTarget(target: EventTarget | null) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
  }

  function onGlobalPaste(event: ClipboardEvent) {
    if (!isAuthed.value || authModalOpen.value || isEditableTarget(event.target)) return;
    const files: File[] = [];
    for (const item of Array.from(event.clipboardData?.items ?? [])) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") || "png";
          const name =
            file.name && file.name !== "image.png" ? file.name : `paste-${Date.now()}.${ext}`;
          files.push(new File([file], name, { type: file.type }));
        }
      }
    }
    if (files.length === 0) return;
    event.preventDefault();
    if (activeTab.value !== "upload") {
      activeTab.value = "upload";
      syncHash("upload");
    }
    void uploadFiles(files);
  }

  onMounted(async () => {
    window.addEventListener("paste", onGlobalPaste);
    tokenDraft.value = localStorage.getItem(STORAGE_KEY) || "";
    token.value = tokenDraft.value;
    void gallery.load(true);
    const hashTab = window.location.hash.replace(/^#\/?/, "").toLowerCase() as TabId;
    if (token.value) {
      busy.value = true;
      try {
        if (await validateToken()) {
          const allowed = tabs.value.some((t) => t.id === hashTab) ? hashTab : "upload";
          activeTab.value = allowed;
          syncHash(allowed);
          await refreshTab(allowed);
        }
      } finally {
        busy.value = false;
      }
    }
  });

  onBeforeUnmount(() => window.removeEventListener("paste", onGlobalPaste));

  return {
    activeTab,
    auditCursor: auditFeed.cursor,
    auditLoading: auditFeed.loading,
    auditLogs: auditFeed.items,
    authModalOpen,
    busy,
    copyText,
    createInvite,
    createToken,
    deleteImage,
    deletingIds,
    disableInvite,
    disableUser,
    endpoint,
    galleryCursor: gallery.cursor,
    galleryItems: gallery.items,
    galleryLoading: gallery.loading,
    galleryTag,
    globalError,
    imageCursor: imagesFeed.cursor,
    imageLoading: imagesFeed.loading,
    images: imagesFeed.items,
    inviteExpiresAt,
    inviteMaxUses,
    invites,
    isAdmin,
    isAuthed,
    lastInviteCode,
    lastRawToken,
    loadAuditLogs: auditFeed.load,
    loadGallery: gallery.load,
    loadImages: imagesFeed.load,
    loginWithToken,
    logout,
    me,
    notice,
    registerForm,
    registerWithInvite,
    retryUpload: uploadOne,
    revokeToken,
    selectableScopes: SCOPES,
    switchTab,
    tabs,
    tokenDraft,
    tokenForm,
    tokens,
    updateImage,
    uploadFiles,
    uploadOpts,
    uploadQueue,
    users,
  };
}
