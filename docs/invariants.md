# WoodFishNest 隐式不变量形式化证明与属性测试规约

本文档系统化梳理 WoodFishNest（`apps/blog` 与共享源码的 `apps/blog-web`）在 **`/works` 3D 作品模块** 与 **全站核心纯函数/状态机模块** 中的隐式不变量，给出数学证明、本轮审计与属性测试（Property-Based Testing）实际捕获的真实反例、修复方案以及对应的自动化属性测试位置。

---

## 一、验证方法论

每条不变量均遵循四段式闭环：

1. **形式化陈述（Statement）**：明确输入域、前置条件与必须恒成立的后置谓词。
2. **证明（Proof）**：基于代码实际表达式给出代数、几何或状态机归纳证明。
3. **真实反例与修复（Counterexample & Fix）**：记录在审计或 PBT 随机探索中真实发现的违例输入及代码修复。
4. **属性测试固化（PBT Binding）**：全部通过确定性 Mulberry32 种子引擎（`apps/blog/tests/properties/pbt.ts`）在 `apps/blog` 与 `apps/blog-web` 双端 Vitest 中持续回归验证。

---

## 二、`/works` 核心模块不变量（W1–W8）

### W1. Case 网格安全框包含、纵横比守恒与两两不相交定理

- **涉及函数**：`resolveWorksCaseGridLayout(count, viewport)`、`getWorksCaseGridSlot(index, count, viewport)`（`apps/blog/src/components/scene/works-orbit-cards.ts`）
- **常量定义**：$W_0 = 352,\; H_0 = 236,\; g_0 = 24,\; S_{\text{side}} = 24,\; S_{\text{top}} = 104,\; S_{\text{bottom}} = 32,\; \delta_y = 18$。
- **形式化陈述**：
  对任意整数 $N \ge 1$ 及桌面视口 $W \ge 1024,\; H \ge 540$，记返回布局为 $(c, r, w, h, g, y_c, H_{\text{grid}})$、各槽位中心为 $(x_i, y_i)$（$0 \le i < N$），则必有：
  1. **容量完备**：$c \cdot r \ge N$ 且 $c, r \ge 1$；
  2. **纵横比守恒**：$w / h = W_0 / H_0 = 352 / 236$；
  3. **安全框包含**：$\forall i,\; x_i - w/2 \ge S_{\text{side}},\; x_i + w/2 \le W - S_{\text{side}},\; y_i - h/2 \ge S_{\text{top}},\; y_i + h/2 \le H - S_{\text{bottom}}$；
  4. **两两不相交**：$\forall i \ne j,\; |x_i - x_j| \ge w + g > w$ 或 $|y_i - y_j| \ge h + g > h$。

- **证明**：
  1. $r = \lceil N / c \rceil \implies c \cdot r \ge N$；候选循环 $c \in [1, \text{maxCols}]$ 至少包含 $c = 1$，故 $c, r \ge 1$。
  2. $w = W_0 \cdot s,\; h = H_0 \cdot s$ 且 $s > 0$，因此 $w / h = W_0 / H_0$ 恒成立。
  3. 令安全走廊宽度 $A_W = W - 2 S_{\text{side}} > 0$、走廊高度 $C_H = H - S_{\text{top}} - S_{\text{bottom}} > 0$、缩放系数
     $$s = \min\!\left(1,\; \frac{A_W}{c W_0 + (c-1)g_0},\; \frac{\max(C_H - 2\delta_y, 1)}{r H_0 + (r-1)g_0}\right).$$
     对任一行中 $m \le c$ 张卡，该行总宽 $R_W = m w + (m-1)g \le c w + (c-1)g = s(c W_0 + (c-1)g_0) \le A_W$。槽位水平居中于 $W/2$，故最左边界 $W/2 - R_W/2 \ge W/2 - A_W/2 = S_{\text{side}}$，最右边界 $W/2 + R_W/2 \le W - S_{\text{side}}$。
     在垂直方向，总高 $H_{\text{grid}} = r h + (r-1)g = s(r H_0 + (r-1)g_0) \le \max(C_H - 2\delta_y, 1) \le C_H$。记余量半宽 $\text{halfSlack} = \max(0, (C_H - H_{\text{grid}})/2)$，下偏移被夹紧为 $y_{\text{off}} = \min(\delta_y s, \text{halfSlack}) \in [0, \text{halfSlack}]$，中心 $y_c = S_{\text{top}} + C_H/2 + y_{\text{off}}$。于是：
     $$y_{\min} = y_c - \frac{H_{\text{grid}}}{2} = S_{\text{top}} + \text{halfSlack} + y_{\text{off}} \ge S_{\text{top}},$$
     $$y_{\max} = y_c + \frac{H_{\text{grid}}}{2} = (H - S_{\text{bottom}}) - (\text{halfSlack} - y_{\text{off}}) \le H - S_{\text{bottom}}.$$
  4. 设 $i \ne j$ 对应行列 $(r_i, k_i) \ne (r_j, k_j)$：若 $r_i \ne r_j$，则 $|y_i - y_j| = |r_i - r_j|(h + g) \ge h + g > h$；若 $r_i = r_j$ 则 $k_i \ne k_j$，故 $|x_i - x_j| = |k_i - k_j|(w + g) \ge w + g > w$。两矩形内部交集必为空。 $\blacksquare$

- **真实反例与修复**：
  - **反例 1a**：原代码硬编码 `maxCols = Math.min(safeCount, 5, ...)`，导致 7 张卡在超宽矮屏（如 `2560×500`）无法采用 `7×1`（0 空槽、96% 缩放），被迫折行并大幅缩小；同时在紧视口上 `centerY` 叠加无夹紧的 `CASE_Y_OFFSET_PX * scale` 导致上下边距不对称并在极端高度下逼近/越过底边安全线。
  - **修复**：取消硬编码 `5` 上限改为按可用宽度自然计算 `maxCols`，并以 `yOffset = Math.min(CASE_Y_OFFSET_PX * scale, halfSlack)` 保证安全框内对称夹紧。现 7 卡在 `1920×600` 择优为对称 `4×2`（1 空槽），在 `2560×500` 择优为 `7×1`（0 空槽）。
- **属性测试**：`apps/blog/tests/properties/works-invariants.property.test.ts`（`W1`、`W7`）；`apps/blog-web/tests/properties/invariants.property.test.ts`。

---

### W2. Case 网格非有限与退化输入全定义性定理

- **形式化陈述**：对任意 JavaScript 数值输入（含 `NaN`、`±Infinity`、$0$、负数），`resolveWorksCaseGridLayout` 与 `getWorksCaseGridSlot` 永不抛出异常，且返回值所有几何字段均满足 `Number.isFinite(v) === true` 及 $w, h > 0$。
- **真实反例与修复**：
  - **反例 2a**：原 `resolveWorksCaseGridLayout(NaN, ...)` 使 `maxCols = NaN`，候选循环 0 次执行导致 `best!` 抛出 `TypeError`。
  - **反例 2b（本轮 PBT Run #1 实测捕获）**：修复 `resolveWorksCaseGridLayout` 后，PBT 在 `input = { count: 667.11, index: NaN, width: NaN, height: -999 }` 上捕获 `getWorksCaseGridSlot` 第 443 行仍使用未消毒的 `viewport.width * 0.5`，导致 `slot.x = NaN`。
  - **修复**：在 `resolveWorksCaseGridLayout`、`getCaseSlotFromLayout`、`getWorksCaseGridSlot` 入口统一以 `Number.isFinite` 规范化 `count`、`index`、`width`、`height`。
- **证明**：规范化后 `safeCount >= 1`、`safeWidth >= 1`、`safeHeight >= 1`、`maxCols >= 1` 均为有限正数，故循环至少迭代一次，`best` 必非空且所有加减乘除/对数运算均作用于有限正数。 $\blacksquare$
- **属性测试**：`W2`。

---

### W3. 3D 卡片两行描述折行与省略号充要性定理

- **涉及函数**：`wrapWorksDescriptionLines(text, maxWidth, measureWidth, maxLines)`（`apps/blog/src/components/scene/works-orbit-cards.ts`）
- **形式化陈述**：对任意 Unicode 字符串 $T$、宽度上限 $M > 0$、单调非负宽度函数 $\mu$ 与行数上限 $L \ge 1$，返回 `{ lines, truncated }` 满足：
  1. $|\text{lines}| \le L$；
  2. $\neg \text{truncated} \implies \text{concat}(\text{lines}) = T$（无丢字，且不伪造尾部 `"…"`）；
  3. $\text{truncated} \implies |\text{lines}| = L$ 且末行以 `"…"` 结尾；
  4. 除单字符超宽边界外，每行均满足 $\mu(\text{line}) \le M$。
- **真实反例与修复**：
  - **反例 3a**：原 `drawCardTexture` 在第 741 行写死 `${line}${i === 1 && lines.length >= 2 ? "…" : ""}`，导致任何**刚好占满 2 行、零字符截断**的作品描述都被错误追加省略号 `"…"`。
  - **反例 3b（R1 审计补充）**：按 UTF-16 `slice(0, -1)` 截断可能劈裂代理对（Emoji / 增补平面汉字），且可能留下紧贴省略号的尾部标点（如 `"让误删可恢复、…"`）。
  - **修复**：抽离纯函数 `wrapWorksDescriptionLines`，使用 `Array.from` 按 Unicode 码点安全截断，并在追加 `"…"` 前剥离尾部顿号/逗号/句号/空白。
- **证明**：循环按 Unicode 码点顺序扫描 $T$。若未触发 `lines.length + 1 >= maxLines` 的提前 `break`，则每个字符恰被并入 `cur` 或推入 `lines` 一次且最后剩余 `cur` 被推入，故 `concat(lines) = T` 且 `truncated = false`；若触发 `break`，此时当前字符 `ch` 未被放入，必有字符丢失，`truncated = true` 且 `lines.length === maxLines`，随后 while 循环在 `last.length > 1` 约束下保证加 `"…"` 后宽度不超过 $M$。 $\blacksquare$
- **属性测试**：`W3`。

---

### W4. Orbit 轨道坐标有界性、景深反单调与 Reduced-Motion 不变性

- **涉及函数**：`createWorksOrbitCardFrame`
- **形式化陈述**：对任意 $N \ge 1$、$t \in \mathbb{R}$、$\phi \in \mathbb{R}$：
  1. $\text{depth} = \sin\theta \in [-1, 1]$，$\text{frontness} = (\text{depth} + 1)/2 \in [0, 1]$；
  2. $\text{scale} = 0.86 - 0.16 \cdot \text{frontness} \in [0.70, 0.86]$，随 `frontness` 严格单调递减（抵消透视投影近大远小）；
  3. 当 `reducedMotion === true` 时，$\theta$ 不含 $t$ 项，故输出对任意 $t_1, t_2$ 严格相等。 $\blacksquare$
- **属性测试**：`W4`。

---

### W5. 中心磁吸径向单调性与发射区包含定理

- **涉及函数**：`isWorksLaunchZone(p)`、`getWorksCenterMagnetStrength(p, reducedMotion)`
- **形式化陈述**：记 $L = 0.28,\; F = 0.78$。对任意 $p \in \mathbb{R}^2$ 及 $\lambda \ge 1$：
  1. $m(p) = \operatorname{clamp}(1 - \|p\|_2 / F, 0, 1) \in [0, 1]$ 且 $m(\lambda p) \le m(p)$；
  2. `reducedMotion === true` 时 $m_{\text{rm}}(p) \le 0.25$；
  3. 若 $p \in \text{LaunchZone}$（即 $\|p\|_\infty \le L$），则 $\|p\|_2 \le \sqrt{2} L \approx 0.396 < F = 0.78$，故必有 $m(p) \ge 1 - \sqrt{2}L/F > 0.49 > 0$。 $\blacksquare$
- **属性测试**：`W5`。

---

### W6. 作品目录数据完整性与文案红线不变量

- **形式化陈述**：`getWorkProjects()` 中 `slug` 互异、包含 `filetomb` 与 `woodfish-theme`、全部 `liveUrl`/`githubUrl` 满足 `isSafeUrl === true`、每项均有对应 `getWorkDetail(slug)`，且全部展示文案不包含任何禁用短语或本机路径。
- **属性测试**：`W6` 及 `apps/blog/tests/content/works.test.ts`。

---

### W7. 7 卡 Orbit 视觉渲染序与点击拾取一致定理

- **涉及函数**：`createWorksOrbitCards` 内 `buildScreenHit` 与 `findTopScreenHit`
- **形式化陈述**：对任意 7 卡 Orbit 帧及任意屏幕点 $p$，若集合 $H(p) = \{c \mid p \in \text{bounds}(c)\}$ 非空，则 `pickHover(raycaster, p)` 返回的卡片 $c^*$ 满足：
  $$\forall c \in H(p),\; \text{renderOrder}(c^*) \ge \text{renderOrder}(c),$$
  且处于拖拽态的卡片（$\text{renderOrder} = 1000$）严格优先于所有非拖拽卡片（$\text{renderOrder} \le 140$）。
- **真实反例与修复**：
  - **反例 7**：原 `buildScreenHit` 仅为拖拽卡传入 `frontness = 1`，而 `findTopScreenHit` 仅判断 `hit.frontness > top.frontness`。当另一张索引靠前的非拖拽轨道卡恰处于 $\theta = \pi/2$（`frontness === 1`）时，迭代顺序在前且 `1 > 1` 为假，导致**视觉上在最顶层（`renderOrder = 1000`）的拖拽卡被背景卡抢占命中**。
  - **修复**：在 `CardScreenHit` 中直接记录实际 `renderOrder`（拖拽卡传入 `frontness = 2` 及真实 `order`），`findTopScreenHit` 按 `(renderOrder, frontness)` 字典序严格取最大元。
- **证明**：字典序 $(\text{renderOrder}, \text{frontness})$ 在有限非空集 $H(p)$ 上为严格全序（在索引与位置相异时），单趟线性扫描必返回最大元 $c^*$，因而与 WebGL `renderOrder` 画家序完全一致。 $\blacksquare$
- **属性测试**：`W7`。

---

### W8. 命令面板检索确定性与基数有界不变量

- **涉及函数**：`searchCommandItems(items, rawQuery, limit)`（`apps/blog/src/content/search-index.ts`）
- **形式化陈述**：对任意查询串 $q$ 与上限 $K \ge 1$，检索为纯函数（重复调用结果完全一致）、输出长度 $\le K$，且 `filetomb` / `obituary` / `obit` / `文件墓碑` 始终将 `work:filetomb` 排在首位。 $\blacksquare$
- **属性测试**：`W8`。

---

## 三、全站核心模块隐式不变量与形式化证明（S1–S10 + 场景副作用）

### S1. `isSafeUrl` SSRF 与协议安全闭包

- **涉及函数**：`isSafeUrl(url)`（`apps/blog/src/utils/input-validator.ts`）
- **形式化陈述**：若 `url` 非 `http:`/`https:` 协议，或其规范化主机名（小写、剥离 IPv6 外层 `[...]` 与末尾 `.`）属于 `localhost` / `*.localhost` / RFC 1918（`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`）/ 回环（`127.0.0.0/8`, `::1`）/ 链路本地（`169.254.0.0/16`, `fe80::/10`）/ CGNAT（`100.64.0.0/10`）/ ULA（`fc00::/7`）/ 映射到私网的 IPv4-mapped IPv6（`::ffff:...`），则必返回 `false`。
- **真实反例与修复**：
  - **反例 S1a**：WHATWG `new URL("http://[::1]/").hostname` 返回带方括号的 `"[::1]"`，原代码 `hostname === "::1"` **永不命中**，导致 `isSafeUrl("http://[::1]/")` 返回 `true`；同时 `172.17..31.x`、`127.0.0.2`、`169.254.169.254` 与 `localhost.` 全部漏网。
  - **反例 S1b（R1 审计 P0-1）**：首版修复中 `host.startsWith("fc") || host.startsWith("fd") || /^fe[89ab]/.test(host)` 未先校验 `host.includes(":")`，导致公网域名 `https://fdroid.org/`、`https://fc2.com/`、`https://feathersjs.com/`、`https://feature.dev/`、`https://february.io/`、`https://fcc.gov/` 被误拒（严重假阳性）。
  - **反例 S1c（R1 审计 P1-5）**：凭据混淆 URL（`https://trusted.com@evil.com/`）与 IPv6 过渡/映射私网段（`::127.0.0.1`、`::ffff:0:127.0.0.1`、`64:ff9b::10.0.0.1`、`64:ff9b:1::1`）未拦截。
  - **修复**：`isSafeUrl` 显式拒绝 `parsed.username || parsed.password`；`isPrivateHost` 仅当 `host.includes(":")` 时进入 128-bit hextet 解析器 `parseIpv6Hextets`，精确按位段判定 `::`、`::1`、`fc00::/7`、`fe80::/10`、`fec0::/10`、`::/96`、`::ffff:0:0/96`、`::ffff:0:0:0/96`、`64:ff9b::/96` 与 `64:ff9b:1::/48`，对全部非冒号公网域名零假阳性。
- **证明**：`URL` 解析失败返回 `false`；协议白名单仅允许 `http:`/`https:`；`isPrivateHost` 逐段判定上述全部私有/回环/保留集合的并集，任一命中即返回 `false`。 $\blacksquare$
- **属性测试**：`S1`（200 组随机私网/IPv6/伪协议 + 120 组公网 URL）。

---

### S2. `validateFriendLinkInput` 空白归一化等价不变量

- **涉及函数**：`validateFriendLinkInput`、`normalizeInput`（`apps/blog/src/utils/friend-link-issue.ts`）
- **形式化陈述**：对任意表单输入 $x$，$\text{validate}(x) = \text{validate}(\text{normalize}(x))$，且 `isValid === (invalidFields.length === 0)`。
- **真实反例与修复**：
  - **反例 S2**：当可选字段 `avatarUrl = "   "`（仅含空白）时，原代码 `if (input.avatarUrl && !isSafeUrl(input.avatarUrl))` 将其判为非法，而 `normalizeInput` 会将其裁剪为空字符串 `""`（合法），产生校验与提交语义分裂。
  - **修复**：`validateFriendLinkInput` 入口直接调用 `normalizeInput(input)` 再校验。
- **证明**：因 `normalizeInput` 对每个字符串字段施加 `.trim()`，而 `.trim()` 幂等（$\text{trim}(\text{trim}(s)) = \text{trim}(s)$），故 $\text{normalize}(\text{normalize}(x)) = \text{normalize}(x)$，从而 $\text{validate}(x) = f(\text{normalize}(x)) = f(\text{normalize}(\text{normalize}(x))) = \text{validate}(\text{normalize}(x))$。 $\blacksquare$
- **属性测试**：`S2`。

---

### S3. `getAuthorRoutePath` 路由闭合性不变量

- **涉及函数**：`getAuthorRoutePath`、`isAuthorRoutePath`、`resolveAuthorPage`（`apps/blog/src/utils/author-route.ts`）
- **形式化陈述**：$\forall p \in \mathbb{R} \cup \{\text{NaN}, \pm\infty\},\; \forall \text{cur} \in \Sigma^*$，`isAuthorRoutePath(getAuthorRoutePath(p, cur)) === true` 且页码属于 $\{1, 2, 3, 4\}$。
- **真实反例与修复**：
  - **反例 S3**：`getAuthorRoutePath(NaN)` 原先返回 `"/author/NaN"`，`isAuthorRoutePath("/author/NaN") === false`。
  - **修复**：以 `Number.isFinite(page)` 兜底回退至 `1`。
- **证明**：`safePage` 被严格限制在整数集合 $\{1, 2, 3, 4\}$，返回值必形如 `/k` 或 `/author/k`（$k \in \{1..4\}$），两者均满足 `isAuthorRoutePath` 正则与 `isValidAuthorPageParam`。 $\blacksquare$
- **属性测试**：`S3`。

---

### S4. `normalizeContentPayload` 幂等性与无协议相对 URL 泄露定理

- **涉及函数**：`normalizeContentPayload`、`normalizeBasePath`（`apps/blog/src/content/content-url-normalizer.ts`）
- **形式化陈述**：对任意路径 $p$ 与任意 `basePath` $b$：
  1. **幂等性**：$N(N(p, b), b) = N(p, b)$；
  2. **安全性**：若 $p$ 为单斜杠根相对路径（$p = \text{"/"} + s,\; s[0] \ne \text{"/"}$），则 $N(p, b)$ 永不以 `"//"` 开头（绝不蜕变为协议相对外域 URL）。
- **真实反例与修复**：
  - **反例 S4a**：当 `basePath = "//"` 时，原 `normalizeBasePath` 保留 `"//"`，导致 `normalizeContentPayload("/favicon.png", "//")` 返回 `"//favicon.png"`（浏览器解析为外域主机 `https://favicon.png`）。
  - **反例 S4b（R1 审计 P1-4）**：当 `basePath = "\\/"` 或 `"\\evil.com"` 时，反斜杠未被规范化，导致输出 `"/\\/favicon.png"` 或 `"/\\evil.com/favicon.png"`（WHATWG URL 解析器将 `/\` 视为协议相对 URL）。
  - **修复**：`normalizeBasePath` 先将所有 `\` 归一化为 `/`，再折叠连续斜杠并剥离首尾斜杠，彻底消除 `"//"` 与 `"/\\"` 协议相对泄露。
- **证明**：规范化后的 $B = \text{normalizeBasePath}(b)$ 要么为 `"/"`，要么形如 `"/seg/"`（首字符后非 `"/"`）。若 $B = \text{"/"}$，则 $N(p, b) = p$，显然幂等且不引入 `"//"`；否则 $N(p, b) = \text{"/seg"} + p$，首字符为单个 `"/"` 且满足 `hasBasePrefix(N(p, b), B) === true`，二次调用直接短路返回原值。 $\blacksquare$
- **属性测试**：`S4`。

---

### S5. `normalizeDocsLinks` 快路径过近似健全性定理

- **涉及函数**：`normalizeDocsLinks`（`apps/blog/src/content/docs-links.ts`）
- **形式化陈述**：快路径跳过条件 $G(h)$ 必须满足：若慢路径会改写 HTML 片段 $h$ 中任意锚点，则 $\neg G(h)$（即快路径绝不产生假阴性）。
- **真实反例与修复**：
  - **反例 S5**：慢路径使用 `/^https:\/\/blog\.woodfish\.site\/posts\//i` 大小写不敏感匹配，但快路径原写 `html.includes("blog.woodfish.site/posts/")`（大小写敏感），会错误跳过 `<a href="https://BLOG.WOODFISH.SITE/posts/go-basics">`。
  - **修复**：快路径改为大小写不敏感正则 `!/\.md|blog\.woodfish\.site\/posts\//i.test(html)`。
- **证明**：慢路径仅在存在含 `.md` 或匹配 `blog.woodfish.site/posts/`（忽略大小写）的 `href` 时发生改写，两者均为快路径正则的严格子集，故快路径永不漏改。 $\blacksquare$
- **属性测试**：`S5`。

---

### S6. `normalizeRotationForTween` $S^1$ 最短测地弧定理

- **涉及函数**：`normalizeRotationForTween`、`shouldTweenRotation`（`apps/blog/src/components/scene/hypercube-rotation.ts`）
- **形式化陈述**：对任意 $(\theta_0, \theta_1) \in \mathbb{R}^3$，输出 $\tilde\theta$ 每分量满足 $|\tilde\theta_k - \theta_{1,k}| \le \pi$ 且 $(\tilde\theta_k - \theta_{0,k}) / (2\pi) \in \mathbb{Z}$。
- **证明**：令 $d = \theta_0 - \theta_1$，$r = (((d + \pi) \bmod 2\pi) + 2\pi) \bmod 2\pi \in [0, 2\pi)$，则 $w = r - \pi \in [-\pi, \pi)$ 且 $w \equiv d \pmod{2\pi}$。故 $\tilde\theta = \theta_1 + w$ 满足 $|\tilde\theta - \theta_1| = |w| \le \pi$ 且 $\tilde\theta - \theta_0 = w - d \in 2\pi\mathbb{Z}$。 $\blacksquare$
- **属性测试**：`S6`。

---

### S7. `createAdaptivePixelRatio` 有界性与有限振荡终止定理

- **涉及函数**：`createAdaptivePixelRatio`、`getScenePixelRatioCap`（`apps/blog/src/components/scene/scene-frame-budget.ts`）
- **形式化陈述**：对任意 $M \in (0, 2]$ 与任意帧时间序列，内部像素比始终满足 $\min(1, M) \le v \le M$，且方向反转次数至多为常量上界（避免 DPR 抖动）。
- **证明**：`step(dir)` 通过 `Math.min(max, Math.max(Math.min(1, max), value + dir * 0.25))` 夹紧区间；每次反向递增 `directionChanges`，达到 `MAX_DIRECTION_CHANGES = 2` 或降级试探无效（`resolutionIneffective = true`）后 `evaluateWindow` 恒返回 `null`，状态机进入吸收态终止振荡。 $\blacksquare$
- **属性测试**：`S7`。

---

### S8. 路由跃迁脉冲反对称性与紧支集定理

- **涉及函数**：`resolveSceneWarpPulse`、`sampleSceneWarpPulse`（`apps/blog/src/components/scene/scene-warp-pulse.ts`）
- **形式化陈述**：对任意不同主面板 $A \ne B$，$\text{pulse}(A, B)$ 与 $\text{pulse}(B, A)$ 方向相反、强度与时长相等；对任意脉冲，采样函数仅在开区间 $(0, D)$ 非零且 $|\text{sample}| \le \text{strength}$。
- **证明**：$\text{distance}(A,B)=|i_B - i_A|$ 对称，$\operatorname{sgn}(i_B - i_A) = -\operatorname{sgn}(i_A - i_B)$。攻击段包络 $1 - (1-u)^3 \in (0, 1]$，衰减段 $1 - t^2(3-2t) \in [0, 1]$，且边界 $a \le 0$ 或 $a \ge D$ 直接返回 $0$。 $\blacksquare$
- **属性测试**：`S8`。

---

### S9. `filterBlogPosts` 子集闭包、分面单调性与缓存隔离定理

- **涉及函数**：`filterBlogPosts`、`sortBlogPosts`（`apps/blog/src/content/blog-hub.ts`）
- **形式化陈述**：对任意文章集合 $P$ 与筛选条件 $F$：
  1. 输出 $R \subseteq P$；
  2. 增加类型/分类/标签过滤条件不增大基数（$|R(F \cup \{c\})| \le |R(F)|$）；
  3. 缓存命中均返回浅拷贝 `[...cached]`，外部修改返回数组绝不污染缓存。 $\blacksquare$
- **属性测试**：`S9`。

---

### S10. 输入清洗幂等性、磁吸指针尺寸下界与场景离场零副作用

- **输入清洗**：`sanitizeSearchQuery` 与 `sanitizeSlug` 输出长度恒 $\le 200$、零 `\p{Cc}` 控制字符，且 `sanitizeSearchQuery` 幂等。
- **磁吸指针**：`resolveMagneticPointerFrame` 在无目标时恒返回 $7\times 7$ 光点，有目标时恒满足 $w, h \ge 24$ 且 $r \ge 4$。
- **ThreeSceneCanvas 离场零副作用（真实反例修复）**：
  - **反例**：原 `ThreeSceneCanvas.vue` 在非 `/works` 路由分支写有 `else if (worksOrbitCards || ...)`，只要用户访问过一次 `/works`，切换到其他页面后每帧（60Hz）都会重复调用 `clearSceneMagneticPointerTarget()`。
  - **修复**：引入精确状态标记 `worksHoveredFromScene`，仅在确实存在激活悬停态时执行一次清理并归零，彻底消除离场 60Hz 副作用。
- **属性测试**：`S10`。

---

## 四、真实反例修复与属性测试总表

| 编号 | 模块 | 发现的真实反例 | 修复方式 | 对应属性测试 |
| --- | --- | --- | --- | --- |
| CE-1 | `works-orbit-cards.ts` | `maxCols = 5` 硬编码与 `centerY` 无夹紧偏移导致 7 卡矮屏布局失衡 | 按可用宽度动态计算 `maxCols`，`yOffset` 以 `halfSlack` 夹紧 | `W1`, `W7` |
| CE-2 | `works-orbit-cards.ts` | `count`/`width`/`index` 为 `NaN` 时抛出 `TypeError` 或产生 `NaN` 槽位 | 全入口 `Number.isFinite` 消毒 | `W2` |
| CE-3 | `works-orbit-cards.ts` | 刚好 2 行未截断的卡片描述仍被错误追加 `"…"` | 抽离 `wrapWorksDescriptionLines` 精确追踪 `truncated` | `W3` |
| CE-4 | `works-orbit-cards.ts` | 拖拽卡（`renderOrder=1000`）与 `frontness=1` 背景卡重叠时 `pickHover` 错选背景卡 | `CardScreenHit` 记录 `renderOrder` 并按 `(renderOrder, frontness)` 择优 | `W7` |
| CE-5 | `ThreeSceneCanvas.vue` | 访问过 `/works` 后在非 `/works` 路由每帧 60Hz 清空全局磁吸目标 | 用 `worksHoveredFromScene` 替代 `worksOrbitCards` 判空 | 生命周期测试 + 代码审计 |
| CE-6 | `input-validator.ts` | `isSafeUrl` 放行 `http://[::1]/`、`172.17..31.x`、`169.254.169.254`、`localhost.` | 规范化主机名并完整拦截 RFC 1918 / 回环 / 链路本地 / IPv6 私网 | `S1` |
| CE-7 | `friend-link-issue.ts` | 空白 `avatarUrl: "   "` 在校验阶段报错却在归一化阶段裁剪为空 | 校验前统一调用 `normalizeInput` | `S2` |
| CE-8 | `author-route.ts` | `getAuthorRoutePath(NaN)` 输出非法路径 `"/author/NaN"` | `Number.isFinite` 保护并回退页码 `1` | `S3` |
| CE-9 | `content-url-normalizer.ts` | `basePath = "//"` 导致根相对路径蜕变为协议相对外域 URL `"//..."` | 剥离首尾冗余斜杠后统一包裹单斜杠 | `S4` |
| CE-10 | `docs-links.ts` | 快路径大小写敏感，漏掉 `https://BLOG.WOODFISH.SITE/posts/...` | 快路径改为 `/\.md\|blog\.woodfish\.site\/posts\//i` | `S5` |
| CE-11 | `input-validator.ts` | `isPrivateHost` 对 `fc*`/`fd*`/`fe*` 公网域名（`fdroid.org`/`fc2.com`/`feathersjs.com`）严重假阳性 | 仅当 `host.includes(":")` 时调用 128-bit IPv6 解析器按 hextet 掩码判定 | `S1` |
| CE-12 | `input-validator.ts` | `user:pass@host` 凭据混淆与 IPv6 过渡/映射私网段（`::127.0.0.1`、`::ffff:0:127.0.0.1`、`64:ff9b::10.0.0.1`）未拦截 | 拒绝 `parsed.username \|\| parsed.password` 并完整解析嵌入式 IPv4 尾 32 位 | `S1` |
| CE-13 | `content-url-normalizer.ts` | `basePath = "\\/"` 或 `"\\evil.com"` 产生 `"/\\..."` 协议相对绕过 | 先将 `\` 替换为 `/` 并折叠连续斜杠再包裹单斜杠 | `S4` |
| CE-14 | `works-orbit-cards.ts` | UTF-16 `slice` 截断可劈裂代理对且在省略号前遗留尾部顿号/逗号 | `Array.from` 码点安全截断并剥离省略号前尾部标点 | `W3` |
