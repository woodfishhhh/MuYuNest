import type { FriendLinkData } from "@/types/content";
import { isSafeUrl } from "@/utils/input-validator";

export type FriendVariantId = 1 | 2 | 3 | 4;
export type FriendStatusFilter = "all" | "online" | "offline";

export interface FriendVariantMeta {
  id: FriendVariantId;
  code: string;
  label: string;
  english: string;
  tagline: string;
}

export const FRIEND_VARIANTS: readonly FriendVariantMeta[] = [
  {
    id: 1,
    code: "01",
    label: "星轨索引",
    english: "ORBITAL INDEX",
    tagline: "同心星轨坐标与右侧精密检视器，呼应主站深空语境。",
  },
  {
    id: 2,
    code: "02",
    label: "精密目录",
    english: "EDITORIAL INDEX",
    tagline: "瑞士建筑杂志式极细分割档案表，聚焦压暗与悬浮预览。",
  },
  {
    id: 3,
    code: "03",
    label: "玻璃名片",
    english: "TACTILE BENTO",
    tagline: "非均匀 Bento 精选节奏与指针追踪微弱高光毛玻璃名片。",
  },
  {
    id: 4,
    code: "04",
    label: "空间画廊",
    english: "SPATIAL DECK",
    tagline: "轻量 CSS 3D 弧形景深名片廊，滚轮拖拽与缩略点阵直跳。",
  },
] as const;

export interface NormalizedFriendItem {
  id: string;
  index: number;
  indexLabel: string;
  name: string;
  link: string;
  safeHref: string | null;
  domain: string;
  avatar: string;
  initials: string;
  descr: string;
  className: string;
  offline: boolean;
  statusLabel: string;
  searchBlob: string;
}

export interface OrbitalNodePosition {
  item: NormalizedFriendItem;
  ring: 1 | 2 | 3;
  ringLabel: string;
  x: number;
  y: number;
  xPct: number;
  yPct: number;
  angleDeg: number;
  floatDelaySec: number;
  floatDurationSec: number;
}

export const ORBITAL_VIEWBOX = {
  width: 920,
  height: 680,
  cx: 460,
  cy: 340,
  rings: [
    { id: 1 as const, rx: 148, ry: 112, label: "内轨 · 常驻伙伴" },
    { id: 2 as const, rx: 282, ry: 212, label: "中轨 · 活跃坐标" },
    { id: 3 as const, rx: 398, ry: 294, label: "外轨 · 失联信号" },
  ],
} as const;

export const SITE_EXCHANGE_FIELDS = [
  { key: "name", label: "名称", value: "woodfish" },
  { key: "link", label: "链接", value: "https://blog.woodfish.site/" },
  {
    key: "avatar",
    label: "头像",
    value: "https://pic1.imgdb.cn/item/682f3d1658cb8da5c807b704.jpg",
  },
  { key: "descr", label: "简介", value: "我喜欢你" },
] as const;

export function buildSiteExchangeSnippet(format: "yaml" | "json"): string {
  if (format === "json") {
    return JSON.stringify(
      {
        name: SITE_EXCHANGE_FIELDS[0].value,
        link: SITE_EXCHANGE_FIELDS[1].value,
        avatar: SITE_EXCHANGE_FIELDS[2].value,
        descr: SITE_EXCHANGE_FIELDS[3].value,
      },
      null,
      2,
    );
  }
  return [
    `- name: ${SITE_EXCHANGE_FIELDS[0].value}`,
    `  link: ${SITE_EXCHANGE_FIELDS[1].value}`,
    `  avatar: ${SITE_EXCHANGE_FIELDS[2].value}`,
    `  descr: ${SITE_EXCHANGE_FIELDS[3].value}`,
  ].join("\n");
}

export function parseVariantQuery(raw: unknown): FriendVariantId {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const normalized = typeof value === "string" ? value.trim() : String(value ?? "").trim();
  if (normalized === "1" || normalized === "01") return 1;
  if (normalized === "2" || normalized === "02") return 2;
  if (normalized === "3" || normalized === "03") return 3;
  if (normalized === "4" || normalized === "04") return 4;
  return 1;
}

export function extractDomain(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).hostname.replace(/^www\./i, "");
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").split(/[/?#]/)[0] || trimmed;
  }
}

export function getSafeFriendHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  return isSafeUrl(trimmed) ? trimmed : null;
}

export function getAvatarInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return "?";
  const chars = Array.from(cleaned);
  return chars.slice(0, 2).join("").toUpperCase();
}

export function normalizeFriendItems(links: readonly FriendLinkData[]): NormalizedFriendItem[] {
  const online = links.filter((item) => !item.offline);
  const offline = links.filter((item) => item.offline);
  const ordered = [...online, ...offline];

  return ordered.map((item, idx) => {
    const domain = extractDomain(item.link);
    const descr = item.descr?.trim() || "独立的网络坐标，等待下一次相遇。";
    const className = item.className?.trim() || "友情链接";
    const safeHref = getSafeFriendHref(item.link);
    const index = idx + 1;
    return {
      id: `${index}-${domain || item.name}`,
      index,
      indexLabel: String(index).padStart(2, "0"),
      name: item.name.trim(),
      link: item.link.trim(),
      safeHref,
      domain,
      avatar: item.avatar?.trim() || "",
      initials: getAvatarInitials(item.name),
      descr,
      className,
      offline: Boolean(item.offline),
      statusLabel: item.offline ? "失联" : "在线",
      searchBlob: `${item.name} ${domain} ${descr} ${className}`.toLowerCase(),
    };
  });
}

export function filterFriendItems(
  items: readonly NormalizedFriendItem[],
  query: string,
  statusFilter: FriendStatusFilter = "all",
  classFilter = "all",
): NormalizedFriendItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  return items.filter((item) => {
    if (statusFilter === "online" && item.offline) return false;
    if (statusFilter === "offline" && !item.offline) return false;
    if (classFilter !== "all" && item.className !== classFilter) return false;
    if (!normalizedQuery) return true;
    return item.searchBlob.includes(normalizedQuery);
  });
}

export function computeOrbitalNodes(
  items: readonly NormalizedFriendItem[],
): OrbitalNodePosition[] {
  const online = items.filter((item) => !item.offline);
  const offline = items.filter((item) => item.offline);

  const innerCount = Math.min(6, Math.max(0, Math.ceil(online.length * 0.32)));
  const ring1Items = online.slice(0, innerCount);
  const ring2Items = online.slice(innerCount);
  const ring3Items = offline;

  const placements: {
    ring: 1 | 2 | 3;
    rx: number;
    ry: number;
    label: string;
    startDeg: number;
    list: NormalizedFriendItem[];
  }[] = [
    {
      ring: 1,
      rx: ORBITAL_VIEWBOX.rings[0].rx,
      ry: ORBITAL_VIEWBOX.rings[0].ry,
      label: ORBITAL_VIEWBOX.rings[0].label,
      startDeg: -72,
      list: ring1Items,
    },
    {
      ring: 2,
      rx: ORBITAL_VIEWBOX.rings[1].rx,
      ry: ORBITAL_VIEWBOX.rings[1].ry,
      label: ORBITAL_VIEWBOX.rings[1].label,
      startDeg: -104,
      list: ring2Items,
    },
    {
      ring: 3,
      rx: ORBITAL_VIEWBOX.rings[2].rx,
      ry: ORBITAL_VIEWBOX.rings[2].ry,
      label: ORBITAL_VIEWBOX.rings[2].label,
      startDeg: -42,
      list: ring3Items,
    },
  ];

  const nodes: OrbitalNodePosition[] = [];

  for (const group of placements) {
    const count = group.list.length;
    if (count === 0) continue;
    const step = 360 / count;
    group.list.forEach((item, idx) => {
      const angleDeg = group.startDeg + idx * step;
      const rad = (angleDeg * Math.PI) / 180;
      const x = ORBITAL_VIEWBOX.cx + Math.cos(rad) * group.rx;
      const y = ORBITAL_VIEWBOX.cy + Math.sin(rad) * group.ry;
      nodes.push({
        item,
        ring: group.ring,
        ringLabel: group.label,
        x,
        y,
        xPct: (x / ORBITAL_VIEWBOX.width) * 100,
        yPct: (y / ORBITAL_VIEWBOX.height) * 100,
        angleDeg,
        floatDelaySec: Number((((idx * 0.43 + group.ring * 0.7) % 3.2)).toFixed(2)),
        floatDurationSec: Number((4.8 + (idx % 4) * 0.65).toFixed(2)),
      });
    });
  }

  return nodes;
}
