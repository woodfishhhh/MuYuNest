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

### I3：鉴权与只读公开画廊隔离闭合

#### 安全边界设计
- 新增无鉴权只读接口 `GET /api/gallery` 严格执行两层隔离：
  1. **查询门禁**：SQL 固定约束 `WHERE is_public = 1 AND deleted_at IS NULL`；新上传图片默认 `is_public = 0`（私有），仅所有者或管理员通过鉴权接口显式公开。
  2. **安全字段投影（`PublicGalleryItem`）**：仅返回 `id`、`displayName`、`altText`、`width`、`height`、`sizeBytes`、`webpSizeBytes`、`defaultVariant`、`url`、`thumbnailUrl`、`tags`、`blogRefCount`、`createdAt`；绝不包含 `ownerUserId`、`relativePath`、`hash`、`deletedAt`、`tokenId`、`email`、`ip` 等任何管理或内部存储字段。
- **鉴权门禁零放宽**：所有管理读/写接口（`/api/me`、`/api/images*`、`/api/upload`、`/api/upload/precheck`、`/api/tokens*`、`/api/invites*`、`/api/users*`、`/api/audit-logs`）均经 Hono `requireAuth(scope?)` 中间件强制校验 Bearer Token、未吊销、未过期、用户未禁用、Scope 与所有权。

---

### I4：确定性游标分页、邀请原子扣减与热路径索引

#### 发现的反例
1. **同毫秒分页跳行**：旧 `GET /api/images` 与 `GET /api/audit-logs` 仅按 `created_at < ?` 翻页。若多张图片在同一毫秒（相同 ISO 时间戳）内并发入库且跨越页边界，后续翻页会永久跳过同毫秒内的其余记录。
2. **全表扫描与 N+1 查询**：
   - `images(hash)` 与 `image_variants(relative_path)` 缺少索引，秒传去重与引用计数随数据量线性退化；
   - `GET /api/images` 对每条图片单独执行一次 `image_variants` 查询（1+24 次 SQL）；
   - `resolveAuthContext` 每次请求同步执行 `UPDATE tokens SET last_used_at` 写盘。

#### 修复方案
- 迁移 `0002_indexes_and_gallery.sql` 补齐 `idx_images_hash_deleted`、`idx_variants_relative_path`、`idx_images_public_created`、`idx_images_deleted_created_id`、`idx_images_owner_deleted_created_id`、`idx_audit_logs_created_id`、`idx_tokens_user_created`。
- 游标升级为复合键 `createdAt|id` 并使用 SQLite 行值比较 `(created_at, id) < (?, ?)`（兼容旧纯时间戳游标），经 17 条同毫秒记录测试验证零跳页、零重复。
- 变体加载改为单条预编译 `json_each(?)` 批量查询消除 N+1；`last_used_at` 按 `token_id` 60 秒节流更新（首次使用立即落盘，吊销与禁用检查仍实时直查数据库，零一致性格降）。
- 邀请注册改用条件原子更新 `UPDATE invites SET used_count = used_count + 1 WHERE id = ? AND used_count < max_uses` 并校验 `changes === 1`，保证并发注册下 `used_count <= max_uses` 严格成立。
