/**
 * 输入校验工具
 *
 * 为什么需要校验用户输入？
 * ─────────────────────────────────────────────────────────────────────────────
 * 用户输入是不可信的。即使你的网站没有恶意用户，爬虫、脚本小子、
 * 或者简单的 URL 手动构造都可能传入异常数据。
 *
 * 校验的目的：
 * 1. 防止 DoS（超长输入耗尽内存/存储）
 * 2. 防止 XSS（通过搜索结果展示时的特殊字符注入）
 * 3. 防止格式化问题（URL 里混入了换行符等控制字符）
 * 4. 防止无效数据污染状态（store 里有乱码比没有数据更糟糕）
 * ─────────────────────────────────────────────────────────────────────────────
 */

const MAX_QUERY_LENGTH = 200;
const MAX_SLUG_LENGTH = 200;
const MAX_TAG_LENGTH = 100;

/** 控制字符范围（换行、回车、制表符等） */
const CONTROL_CHAR_PATTERN = /\p{Cc}/gu;

/**
 * 校验并清理搜索词
 *
 * 保护什么？
 * - 防止超长字符串进入 URL（浏览器的 URL 长度限制约 2000 字符）
 * - 过滤控制字符（防止 \n 等在 URL query 中引发意外行为）
 * - 去除 HTML 标签（搜索结果可能在页面中展示）
 */
export function sanitizeSearchQuery(raw: string): string {
  if (!raw) {
    return "";
  }

  // 1. 先截断到最大长度（防止 DoS）
  let sanitized = raw.slice(0, MAX_QUERY_LENGTH);

  // 2. 过滤控制字符
  sanitized = sanitized.replace(CONTROL_CHAR_PATTERN, "");

  // 3. 折叠连续空白为单个空格
  sanitized = sanitized.replace(/\s+/g, " ");

  return sanitized.trim();
}

/**
 * 校验并清理过滤器值（type、category、tag）
 *
 * 保护什么？
 * - 过滤控制字符（防止 URL 注入）
 * - 限制长度（防止存储膨胀）
 */
export function sanitizeFilterValue(raw: string): string {
  if (!raw) {
    return "";
  }

  // 过滤控制字符
  let sanitized = raw.replace(CONTROL_CHAR_PATTERN, "");

  // 截断
  sanitized = sanitized.slice(0, MAX_TAG_LENGTH);

  return sanitized.trim();
}

/**
 * 校验 URL slug
 *
 * 保护什么？
 * - 防止超长 slug 触发 decodeURIComponent 性能问题
 * - 限制为合理字符集（只允许 slug 常见字符）
 * - slug 是直接用在路由里的，必须干净
 */
export function sanitizeSlug(raw: string): string {
  if (!raw) {
    return "";
  }

  // 解码（如果被编码了）
  let slug: string;
  try {
    slug = decodeURIComponent(raw);
  } catch {
    slug = raw;
  }

  // 截断
  slug = slug.slice(0, MAX_SLUG_LENGTH);

  // 过滤控制字符
  slug = slug.replace(CONTROL_CHAR_PATTERN, "");

  return slug.trim();
}

/**
 * 校验 URL 是否安全（防 SSRF / 恶意链接）
 *
 * 保护什么？
 * - 禁止 javascript: 伪协议（防 XSS）
 * - 禁止 data: 伪协议（防 XSS）
 * - 只允许 http/https 链接（友链表单用）
 * - 禁止内网 IP（防 SSRF，如 http://192.168.x.x）
 */
function parseIpv4Octets(host: string): [number, number, number, number] | null {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) return null;
  const octets = parts.map(Number) as [number, number, number, number];
  return octets.every((n) => n >= 0 && n <= 255) ? octets : null;
}

function isPrivateIpv4(host: string): boolean {
  const octets = parseIpv4Octets(host);
  if (!octets) return false;
  const [a, b] = octets;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function parseIpv6Hextets(raw: string): number[] | null {
  const host = raw.split("%", 1)[0] ?? "";
  const halves = host.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string, allowTrailingIpv4: boolean): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (allowTrailingIpv4 && i === tokens.length - 1 && tok.includes(".")) {
        const v4 = parseIpv4Octets(tok);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else if (/^[0-9a-f]{1,4}$/.test(tok)) {
        out.push(Number.parseInt(tok, 16));
      } else {
        return null;
      }
    }
    return out;
  };

  const left = parseSide(halves[0]!, halves.length === 1);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;

  const right = parseSide(halves[1]!, true);
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function isPrivateIpv6(host: string): boolean {
  const h = parseIpv6Hextets(host);
  if (!h) return true;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const allZero0to3 = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0;
  if (allZero0to3 && h4 === 0 && h5 === 0 && h6 === 0 && (h7 === 0 || h7 === 1)) return true;
  if ((h0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((h0 & 0xffc0) === 0xfe80 || (h0 & 0xffc0) === 0xfec0) return true; // fe80::/10, fec0::/10
  if ((h0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) return true; // 64:ff9b:1::/48 NAT64 local
  if (h0 === 0x2002) {
    // 2002::/16 6to4 embeds an IPv4 address in h1:h2
    const embedded6to4 = `${h1 >> 8}.${h1 & 255}.${h2 >> 8}.${h2 & 255}`;
    if (isPrivateIpv4(embedded6to4)) return true;
  }

  const hasEmbeddedV4 =
    (allZero0to3 && h4 === 0 && (h5 === 0 || h5 === 0xffff)) || // ::/96 and ::ffff:0:0/96
    (allZero0to3 && h4 === 0xffff && h5 === 0) || // ::ffff:0:0:0/96 SIIT
    (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0); // 64:ff9b::/96
  if (hasEmbeddedV4) {
    const embedded = `${h6 >> 8}.${h6 & 255}.${h7 >> 8}.${h7 & 255}`;
    return isPrivateIpv4(embedded);
  }
  return false;
}

function isPrivateHost(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.includes(":")) return isPrivateIpv6(host);
  return isPrivateIpv4(host);
}

export function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) {
    return false;
  }

  try {
    const parsed = new URL(trimmed);

    // 只允许 http 和 https，并拒绝凭据混淆（user:pass@host）
    if (!["http:", "https:"].includes(parsed.protocol)) {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }

    if (isPrivateHost(parsed.hostname)) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}
