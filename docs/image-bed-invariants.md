# 木鱼图库（Image Bed）隐式不变量与反例修复证明

本文档系统记录 `apps/image-bed-api` 与 `apps/image-bed-web` 的核心隐式不变量、在审计与建模中发现的反例、工程修复方案以及对应的自动化证明测试（Vitest + `fast-check`）。

---

## 一、不变量总览

| 编号 | 名称 | 核心断言 | 自动化证明 |
|---|---|---|---|
| **I1** | 存储引用计数与磁盘双射不变量 | 任意静默状态下，数据库 `image_variants.relative_path` 集合与磁盘 `imageRoot` 下物理文件集合严格相等（无悬空引用、无孤儿文件） | `tests/invariants.test.ts`（PBT 状态机 + 共享哈希硬删 + 并发删传竞态） |
| **I2** | 路径沙箱闭合不变量 | `resolveUnderRoot(root, rel)` 若不抛 `UPLOAD_INVALID_PATH`，返回值恒严格位于 `path.resolve(root)` 内部，无 `..`、空字节、盘符或 UNC 逃逸 | `tests/invariants.test.ts`（`fast-check` 600 轮随机对抗输入） |
| **I3** | 鉴权与只读公开画廊隔离不变量 | `GET /api/gallery` 仅返回 `is_public = 1 AND deleted_at IS NULL` 的安全投影字段；所有写接口与私有接口恒要求有效 Bearer Token、Scope 与所有权 | `tests/invariants.test.ts`（字段黑名单 + 全接口 401/403 闭环） |
| **I4** | 分页单调确定性与配额边界不变量 | 复合游标 `(created_at, id)` 在同毫秒并发写入下零跳页、零重复；邀请码 `used_count <= max_uses` 事务原子守恒；限流器桶数恒满足 `size <= maxEntries` | `tests/invariants.test.ts` + `tests/api.test.ts` |

---

## 二、反例狩猎与修复详述

### I1：共享哈希物理文件引用计数 & 并发删传竞态

#### 发现的反例
1. **多记录共享哈希误删（Shared-Hash Hard-Delete Counterexample）**：
   - 当不同用户或重复上传通过相同内容 `hash`（或客户端 SHA-256 秒传预检）创建两条记录 `img_A` 与 `img_B` 时，二者在 `image_variants` 中指向相同的 `original/...`、`webp/...`、`thumbs/...` 物理路径。
   - 若硬删 `img_A` 时直接按其变体路径删除物理文件，会直接破坏 `img_B`（无论 `img_B` 处于活跃态还是可恢复的软删态）指向的物理文件，产生悬空链接。
2. **跨月锁键分裂与并发删传竞态（Cross-Boundary Lock & Delete-vs-Upload Race）**：
   - 旧版 `uploadContentLock` 使用 `${year}/${month}/${hash}` 作为锁键，且仅用于 `POST /api/upload`，未与删除/秒传/恢复共享。
   - 反例路径 A（误删刚写入的活文件）：请求 1 执行 `DELETE /api/images/img_A?hard=true`，删完数据库行并查得剩余引用数为 0，在执行 `rm(file)` 之前，请求 2 并发完成同 `hash` 上传写入磁盘并提交 `img_B`；随后请求 1 的 `rm(file)` 把 `img_B` 刚写入的物理文件删毁。
   - 反例路径 B（孤儿物理文件泄漏）：上传写盘后数据库写入失败触发回滚清理，与并发硬删交错，导致剩余引用数判定失准、磁盘残留孤儿文件。

#### 修复方案与证明思路
- **统一按 `hash` 键化的异步互斥锁**：所有涉及物理文件生命周期的路径（`POST /api/upload`、`POST /api/upload/precheck`、`DELETE /api/images/:id` 软删与 `?hard=true` 硬删、`POST /api/images/:id/restore` 恢复）均共持同一个 `KeyedAsyncLock`，锁键统一为 64 位 SHA-256 `hash`。
- **事务内原子核对剩余引用数**：
  - `hardDeleteImage` 在单个 SQLite 事务中先读取目标变体路径、删除 `image_variants` 与 `images` 行、写入 `image.purge` 审计日志，再通过索引 `idx_variants_relative_path` 查询每个 `relative_path` 是否仍有残留引用（含软删记录，以保护可恢复性）；仅将引用数归零的路径返回为 `unreferencedPaths`。
  - 物理删除 `unlinkUnderRoot` 必须在**释放 `hash` 互斥锁之前**完成，彻底消除删盘与并发写盘的交错窗口。
- **验证结果**：`tests/invariants.test.ts` 的 `fast-check` 状态机随机生成 15 组 8–20 步混合操作序列（上传 / 秒传预检 / 软删 / 恢复 / 硬删），并在 10 轮高竞争 `Promise.all([hardDelete, upload, precheck])` 并发压测后逐轮核对磁盘文件集 `diskPaths === dbPaths`，全部零误差通过。

---

### I2：路径沙箱闭合性（`resolveUnderRoot`）

#### 发现的反例
- 旧实现仅调用 `path.resolve(root, relativePath)` 并判断 `finalPath.startsWith(prefix)`，在 Windows 与跨平台输入下存在以下边界缺口：
  1. **空字节与控制字符**：`"original/2026/a.png\0.jpg"` 不会被 `path.resolve` 拦截，但会污染底层系统调用；
  2. **URL 编码 / 双重编码穿越**：`"%2e%2e/secret.png"`、`"%252e%252e%252fsecret.png"` 或含 `%00` 的路径；
  3. **Windows 盘符、UNC 路径与 NTFS Alternate Data Streams**：`"C:relative.png"`、`"\\\\server\\share\\x"`、`"a.png:Zone.Identifier"`；
  4. **Windows 大小写敏感差异**：盘符大小写差异可能导致前缀比对误判。

#### 修复方案与证明思路
- `resolveUnderRoot` 在解析前对原始字符串、一次 URL 解码及二次 URL 解码执行三层语法门禁，拒绝空串、控制字符 `[\u0000-\u001f]`、前导 `/` 或 `\`、含 `:`（盘符与 ADS）、任何平台的绝对路径判定以及 `.` / `..` 路径段。
- 解析后校验 `rel = path.relative(normalizedRoot, finalPath)` 非空、非绝对、无 `.` / `..` 段，并满足严格前缀包含（Windows 下同时校验大小写不敏感前缀）。
- **验证结果**：`fast-check` 600 轮随机对抗路径测试 + 16 个显式攻击向量全部抛出 `UPLOAD_INVALID_PATH`，100 轮合法内容寻址路径全部通过且满足严格子路径后置条件。

---

### I3：鉴权、最小权限 Scope 与跨租户秒传隔离闭合

#### 发现的反例与修复
1. **无字节秒传预检跨租户私有/软删图窃取（Precheck Cross-Tenant Oracle Counterexample）**：
   - 早期实现中 `POST /api/upload/precheck` 复用了全表 `hash` 检索且回退命中软删记录，也未校验 `sizeBytes <= maxUploadBytes` 与 MIME 白名单，导致其他成员仅凭 64 位 SHA-256 哈希即可复用、复活并公开他人私有软删图。
   - **修复**：将模板检索拆分为两个严格边界：
     - `POST /api/upload/precheck`（无图片字节）仅调用 `findPrecheckTemplate(hash, ownerUserId)`，SQL 强约束 `WHERE hash = ? AND deleted_at IS NULL AND (owner_user_id = ? OR is_public = 1)`，仅允许命中本人活跃图或已显式公开的活跃图，并二次核查 `sizeBytes <= env.maxUploadBytes` 与 MIME 白名单；
     - 跨用户物理文件去重（`findUploadDedupTemplate`）**仅**在提交完整图片字节且通过 MIME/体积校验后的 `POST /api/upload` 路径执行。
2. **管理员受限 Scope 令牌垂直提权（Admin Scope Short-Circuit Counterexample）**：
   - 早期 `ensureScope` 存在 `ctx.user.role === "admin" || ...` 短路，且 `requireAuth("admin-only")` 未复核令牌是否持有 `"admin"` scope，导致 `role = "admin", scopes = ["upload"]` 的最小权限上传令牌可访问 `/api/users`、`/api/audit-logs` 并通过 `POST /api/tokens` 签发全权限 `["admin"]` 令牌。
   - **修复**：`ensureScope` 严格只认令牌自身 scope（`ctx.scopes.includes(scope) || ctx.scopes.includes("admin")`）；`requireAuth("admin-only")`、`POST /api/tokens` 特权 scope 签发、跨用户资源管理与 `PATCH blogRefCount` 均同时要求 `role === "admin" && ensureScope(auth, "admin")`；`POST /api/users/:id/disable` 禁止管理员自禁用或禁用其他管理员。

#### 只读公开画廊安全边界
- 新增无鉴权只读接口 `GET /api/gallery` 严格执行两层隔离：
  1. **查询门禁**：SQL 固定约束 `WHERE is_public = 1 AND deleted_at IS NULL`；新上传图片默认 `is_public = 0`（私有），仅所有者或管理员通过鉴权接口显式公开。
  2. **安全字段投影（`PublicGalleryItem`）**：仅返回 `id`、`displayName`、`altText`、`width`、`height`、`sizeBytes`、`webpSizeBytes`、`defaultVariant`、`url`、`thumbnailUrl`、`tags`、`blogRefCount`、`createdAt`；绝不包含 `ownerUserId`、`relativePath`、`hash`、`deletedAt`、`tokenId`、`email`、`ip` 等任何管理或内部存储字段。
- **鉴权门禁零放宽**：所有管理读/写接口（`/api/me`、`/api/images*`、`/api/upload`、`/api/upload/precheck`、`/api/tokens*`、`/api/invites*`、`/api/users*`、`/api/audit-logs`）均经 Hono `requireAuth(scope?)` 中间件强制校验 Bearer Token、未吊销、未过期、用户未禁用、令牌自身 Scope 与所有权。

---

### I4：确定性游标分页、标签 SQL 下推、原子迁移与热路径索引

#### 发现的反例
1. **同毫秒分页跳行 & 畸形游标静默吞错**：旧版仅按 `created_at < ?` 翻页导致同毫秒并发记录跨页丢失；非法游标字符串会静默返回空集或首页。
2. **公开画廊按标签筛选窗口截断**：若先取有限窗口再在 JS 内存按标签过滤，较早的匹配标签记录会被永久截断遗漏。
3. **非原子数据库迁移**：SQLite 不支持 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`，未包裹事务的迁移一旦中途失败会永久阻塞后续启动。
4. **全表扫描与 N+1 查询**：
   - `images(hash)` 与 `image_variants(relative_path)` 缺少索引，秒传去重与引用计数随数据量线性退化；
   - `GET /api/images` 对每条图片单独执行一次 `image_variants` 查询（1+24 次 SQL）；
   - `resolveAuthContext` 每次请求同步执行 `UPDATE tokens SET last_used_at` 写盘。

#### 修复方案
- 迁移 `0002_indexes_and_gallery.sql` 补齐 `idx_images_hash_deleted`、`idx_variants_relative_path`、`idx_images_public_created`、`idx_images_deleted_created_id`、`idx_images_owner_deleted_created_id`、`idx_audit_logs_created_id`、`idx_tokens_user_created`，且 `runMigrations` 将每条迁移的 `db.exec(sql)` 与 `_migrations` 记录包在单个 `db.transaction` 中原子提交。
- 游标升级为复合键 `createdAt|id` 并使用 SQLite 行值比较 `(created_at, id) < (?, ?)`（兼容旧纯时间戳游标），严格校验 ISO 时间戳合法性（畸形游标返回 `400 VALIDATION_FAILED`）。
- 公开画廊标签筛选通过 `EXISTS (SELECT 1 FROM json_each(images.tags) WHERE value = ?)` 下推至 SQL，经 50+10 跨页测试验证零漏行、零截断。
- 变体加载改为单条预编译 `json_each(?)` 批量查询消除 N+1；`last_used_at` 按 `token_id` 60 秒节流更新（首次使用立即落盘，吊销与禁用检查仍实时直查数据库，零一致性格降）。
- 邀请注册改用条件原子更新 `UPDATE invites SET used_count = used_count + 1 WHERE id = ? AND used_count < max_uses` 并校验 `changes === 1`，保证并发注册下 `used_count <= max_uses` 严格成立。
