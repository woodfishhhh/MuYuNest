#!/usr/bin/env node
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import yaml from "js-yaml";
import { chromium } from "playwright";

import {
  getFriendLinkStatusPath,
  normalizeFriendLinkUrl,
  readFriendLinkStatus,
  writeFriendLinkStatus,
} from "./content/friend-link-status.js";
import { resolveAssetReference, toSitePublicUrl } from "./content/generator-core.js";
import { resolveBlogPaths, type BlogPathOverrides } from "./paths.js";

const execFileAsync = promisify(execFile);

export interface FriendLinkIssueData {
  siteName: string;
  siteUrl: string;
  friendPageUrl: string;
  avatarUrl: string;
  description: string;
  contact: string;
}
export interface FriendLinkData {
  name: string;
  link: string;
  avatar?: string;
  descr?: string;
  className?: string;
  offline?: boolean;
}
export interface GitHubIssue {
  body?: string | null;
  comments_url?: string;
  created_at: string;
  html_url?: string;
  number: number;
  pull_request?: unknown;
  state?: string;
  title: string;
}
export interface OwnFriendLink {
  avatar: string;
  descr: string;
  link: string;
  name: string;
}
export interface ReciprocalLinkCheckResult {
  checkedUrls: string[];
  found: boolean;
  matchedUrl?: string;
  indeterminate?: boolean;
}
export interface FriendLinkAvailabilityResult {
  available: boolean;
  status?: number;
  error?: string;
}

export const WOODFISH_FRIEND_LINK: OwnFriendLink = {
  name: "woodfish",
  link: "https://blog.woodfish.site/",
  avatar: "https://pic1.imgdb.cn/item/682f3d1658cb8da5c807b704.jpg",
  descr: "我喜欢你",
};

const FRIEND_LINK_TITLE_PREFIX = "[Friend Link]";
const MARKERS = {
  initial: "<!-- woodfish-friend-bot:initial -->",
  accepted: "<!-- woodfish-friend-bot:accepted -->",
  rejected: "<!-- woodfish-friend-bot:rejected -->",
  retry: "<!-- woodfish-friend-bot:retry -->",
} as const;
const DEFAULT_WAIT_MS = 60 * 60 * 1000;
const BOT_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "user-agent": "WoodfishFriendLinkBot/1.0",
};

const readString = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const getFriendLinkYamlPath = (appRoot: string) =>
  path.join(appRoot, "content/source/blog/source/_data/link.yml");

export function parseFriendLinkIssueBody(body: string): FriendLinkIssueData | null {
  const fields = new Map<string, string>();
  for (const line of body.split(/\r?\n/)) {
    const match = line.match(/^\s*-\s*([^:]+):\s*(.*)\s*$/);
    if (match) fields.set(match[1]!.trim().toLowerCase(), match[2]!.trim());
  }
  const parsed: FriendLinkIssueData = {
    siteName: fields.get("site name") ?? "",
    siteUrl: fields.get("site url") ?? "",
    friendPageUrl: fields.get("friend page url") ?? "",
    avatarUrl: fields.get("avatar url") ?? "",
    description: fields.get("short description") ?? "",
    contact: fields.get("your name / contact") ?? "",
  };
  return parsed.siteName &&
    parsed.siteUrl &&
    parsed.friendPageUrl &&
    parsed.description &&
    parsed.contact
    ? parsed
    : null;
}

export function buildInitialFriendLinkComment(ownLink: OwnFriendLink) {
  return [
    MARKERS.initial,
    "收到友链申请啦！机器人每天北京时间 00:00 检验友链；新申请至少等待 1 小时，确认没有反链会自动关闭，暂时无法访问则会等下一轮重试。",
    "",
    "请先在您的博客友链中加入 woodfish 的友链喔：",
    "",
    `- 名字：${ownLink.name}`,
    `- 链接：${ownLink.link}`,
    `- 头像：${ownLink.avatar}`,
    `- 描述：${ownLink.descr}`,
    "",
    "请确认 issue 里的友链页链接可以直接访问，并且该页面能看到 woodfish 的友链信息。检测会兼容客户端渲染和滚动懒加载。",
    "",
    "如果到时检测到反链，我会自动把你的站点加入这里的友链并关闭 issue。",
  ].join("\n");
}

export function shouldReviewIssue(createdAt: string, now = new Date(), waitMs = DEFAULT_WAIT_MS) {
  const createdTime = Date.parse(createdAt);
  return Number.isFinite(createdTime) && now.getTime() - createdTime >= waitMs;
}

function normalizeHtmlForSearch(html: string) {
  return html
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replaceAll("\\/", "/")
    .replace(/\/+("|'|\s|>|<)/g, "$1")
    .toLowerCase();
}

function containsOwnFriendLink(html: string, ownLink: OwnFriendLink) {
  const normalized = normalizeHtmlForSearch(html);
  const targets = [ownLink.link, ownLink.link.replace(/\/+$/, "")].map((s) => s.toLowerCase());
  return (
    targets.some((t) => t && normalized.includes(t)) ||
    (normalized.includes(ownLink.name.toLowerCase()) &&
      normalized.includes(ownLink.descr.toLowerCase()))
  );
}

function isUnsafeIp(hostname: string) {
  if (hostname === "::1" || hostname === "0:0:0:0:0:0:0:1" || /^(?:fc|fd|fe80:)/.test(hostname))
    return true;
  const parts = hostname.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d+$/.test(p))) return false;
  const octets = parts.map(Number);
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return true;
  const [a, b] = octets as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

function normalizeFetchUrl(siteUrl: string) {
  let parsed: URL;
  try {
    parsed = new URL(siteUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || isUnsafeIp(host)) return null;
  if (!parsed.pathname || parsed.pathname === "/") parsed.pathname = "/";
  return parsed.toString();
}

function normalizeComparableUrl(value: string) {
  try {
    const parsed = new URL(value.trim());
    parsed.hash = "";
    return parsed.toString().replace(/\/+$/, "").toLowerCase();
  } catch {
    return value.trim().replace(/\/+$/, "").toLowerCase();
  }
}

async function fetchPageText(url: string) {
  const res = await fetch(url, { headers: BOT_HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.text();
}

async function fetchPageStatus(url: string) {
  const res = await fetch(url, {
    headers: BOT_HEADERS,
    redirect: "follow",
    signal: AbortSignal.timeout(15_000),
  });
  return res.status;
}

async function renderPageWithBrowser(url: string) {
  const executablePath = process.env.PLAYWRIGHT_BOT_EXECUTABLE_PATH?.trim();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });
  try {
    const context = await browser.newContext({
      serviceWorkers: "block",
      userAgent: BOT_HEADERS["user-agent"],
      viewport: { height: 900, width: 1280 },
    });
    const page = await context.newPage();
    const res = await page.goto(url, { timeout: 15_000, waitUntil: "domcontentloaded" });
    if (!res || res.status() >= 400)
      throw new Error(`Rendered page returned an unusable response for ${url}`);
    await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => undefined);
    await page.waitForTimeout(750);
    for (let pass = 0; pass < 6; pass += 1) {
      await page.evaluate(() => {
        window.scrollTo(0, document.documentElement.scrollHeight);
        for (const el of document.querySelectorAll<HTMLElement>("*")) {
          const style = window.getComputedStyle(el);
          if (
            el.scrollHeight > el.clientHeight &&
            (style.overflowY === "auto" || style.overflowY === "scroll")
          )
            el.scrollTop = el.scrollHeight;
        }
      });
      await page.waitForTimeout(500);
    }
    const html = await page.content();
    const norm = normalizeHtmlForSearch(html);
    if (
      norm.includes("just a moment...") ||
      norm.includes("enable javascript and cookies to continue") ||
      norm.includes("cf-chl-")
    ) {
      throw new Error(`Rendered page appears to be a bot challenge for ${url}`);
    }
    return html;
  } finally {
    await browser.close();
  }
}

export async function verifyReciprocalLink(
  friendPageUrl: string,
  ownLink: OwnFriendLink,
  options: {
    fetchText?: (url: string) => Promise<string>;
    renderPageText?: (url: string) => Promise<string>;
  } = {},
): Promise<ReciprocalLinkCheckResult> {
  const fetchText = options.fetchText ?? fetchPageText;
  const renderPageText = options.renderPageText ?? renderPageWithBrowser;
  const targetUrl = normalizeFetchUrl(friendPageUrl);
  const checkedUrls = [targetUrl ?? friendPageUrl.trim()].filter(Boolean);
  if (!targetUrl) return { checkedUrls, found: false };

  try {
    if (containsOwnFriendLink(await fetchText(targetUrl), ownLink))
      return { checkedUrls, found: true, matchedUrl: targetUrl };
  } catch {
    /* fall through to browser check */
  }

  try {
    if (containsOwnFriendLink(await renderPageText(targetUrl), ownLink))
      return { checkedUrls, found: true, matchedUrl: targetUrl };
  } catch {
    return { checkedUrls, found: false, indeterminate: true };
  }
  return { checkedUrls, found: false };
}

function readFriendGroups(rawYaml: string) {
  const data = (yaml.load(rawYaml) as { links?: unknown } | undefined) ?? {};
  return Array.isArray(data.links)
    ? data.links
        .map((g) => (typeof g === "object" && g !== null ? (g as Record<string, unknown>) : {}))
        .filter((g) => Array.isArray(g.link_list))
    : [];
}

function readFriendLinksFromYaml(rawYaml: string) {
  return readFriendGroups(rawYaml).flatMap((group) =>
    (group.link_list as unknown[])
      .map((item) =>
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {},
      )
      .map((item) => ({ name: readString(item.name), link: readString(item.link) }))
      .filter((item) => item.name && item.link),
  );
}

export function mergeFriendLinkIntoYaml(rawYaml: string, friend: FriendLinkIssueData) {
  const existing = readFriendLinksFromYaml(rawYaml);
  const normUrl = normalizeComparableUrl(friend.siteUrl);
  if (
    existing.some(
      (item) =>
        normalizeComparableUrl(item.link) === normUrl ||
        item.name.trim().toLowerCase() === friend.siteName.trim().toLowerCase(),
    )
  ) {
    return { changed: false, content: rawYaml };
  }
  const lines = [
    `      - name: ${JSON.stringify(friend.siteName.trim())}`,
    `        link: ${JSON.stringify(friend.siteUrl.trim())}`,
  ];
  if (friend.avatarUrl.trim())
    lines.push(`        avatar: ${JSON.stringify(friend.avatarUrl.trim())}`);
  lines.push(`        descr: ${JSON.stringify(friend.description.trim())}`);
  return {
    changed: true,
    content: `${rawYaml}${rawYaml.endsWith("\n") ? "" : "\n"}${lines.join("\n")}\n`,
  };
}

export async function buildFriendLinksFromYaml(options: {
  appRoot: string;
  linkPath: string;
  publicRoot: string;
  siteBasePath?: string;
}) {
  const raw = await readFile(options.linkPath, "utf8");
  const offlineLinks = await readFriendLinkStatus(getFriendLinkStatusPath(options.linkPath));
  const result: FriendLinkData[] = [];

  for (const group of readFriendGroups(raw)) {
    const className = readString(group.class_name);
    for (const item of group.link_list as unknown[]) {
      const record =
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
      const name = readString(record.name);
      const link = readString(record.link);
      if (!name || !link) continue;
      const rawAvatar = readString(record.avatar);
      const avatar = rawAvatar
        ? ((await resolveAssetReference(rawAvatar, {
            sourceFilePath: options.linkPath,
            publicDir: options.publicRoot,
            siteBasePath: options.siteBasePath,
            sourceProjectRoot: options.appRoot,
            reuseGeneratedAssets: true,
          })) ?? toSitePublicUrl(rawAvatar, options.siteBasePath))
        : "";
      const descr = readString(record.descr);
      result.push({
        name,
        link,
        ...(avatar ? { avatar } : {}),
        ...(descr ? { descr } : {}),
        ...(className ? { className } : {}),
        ...(offlineLinks.has(normalizeFriendLinkUrl(link)) ? { offline: true } : {}),
      });
    }
  }
  return result;
}

export async function syncFriendLinksJson(options: BlogPathOverrides = {}) {
  const paths = resolveBlogPaths(options);
  const linkPath = getFriendLinkYamlPath(paths.appRoot);
  const generatedPath = path.join(paths.generatedRoot, "friends.json");
  const friendLinks = await buildFriendLinksFromYaml({
    appRoot: paths.appRoot,
    linkPath,
    publicRoot: paths.publicRoot,
  });
  await writeFile(generatedPath, `${JSON.stringify(friendLinks, null, 2)}\n`, "utf8");
  return { friendLinks, generatedPath, linkPath };
}

export async function checkFriendLinkAvailability(
  linkUrl: string,
  options: { fetchStatus?: (url: string) => Promise<number>; retryDelayMs?: number } = {},
): Promise<FriendLinkAvailabilityResult> {
  const targetUrl = normalizeFetchUrl(linkUrl);
  if (!targetUrl) return { available: false, error: "Invalid or unsafe URL" };
  const fetchStatus = options.fetchStatus ?? fetchPageStatus;
  const retryDelayMs = options.retryDelayMs ?? 400;
  let lastError = "Unknown connection error";

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const status = await fetchStatus(targetUrl);
      if (status >= 200 && status < 400) return { available: true, status };
      lastError = `HTTP ${status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    if (attempt === 0 && retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs));
  }
  return { available: false, error: lastError };
}

export async function collectOfflineFriendLinks(
  links: Array<Pick<FriendLinkData, "link">>,
  options: {
    checkLink?: (url: string) => Promise<FriendLinkAvailabilityResult>;
    excludeLinks?: string[];
  } = {},
) {
  const checkLink = options.checkLink ?? checkFriendLinkAvailability;
  const excluded = new Set(
    (options.excludeLinks ?? []).map(normalizeFriendLinkUrl).filter(Boolean),
  );
  const offline = new Set<string>();
  for (const friend of links) {
    const norm = normalizeFriendLinkUrl(friend.link);
    if (!norm || excluded.has(norm)) continue;
    if (!(await checkLink(friend.link)).available) offline.add(norm);
  }
  return [...offline].sort();
}

class GitHubClient {
  constructor(
    private readonly token: string,
    private readonly owner: string,
    private readonly repo: string,
  ) {}
  async listOpenFriendIssues() {
    const issues = await this.request<GitHubIssue[]>(
      `/repos/${this.owner}/${this.repo}/issues?state=open&per_page=100`,
    );
    return issues.filter(
      (issue) => !issue.pull_request && issue.title.startsWith(FRIEND_LINK_TITLE_PREFIX),
    );
  }
  listComments(issueNumber: number) {
    return this.request<{ body?: string | null }[]>(
      `/repos/${this.owner}/${this.repo}/issues/${issueNumber}/comments?per_page=100`,
    );
  }
  addComment(issueNumber: number, body: string) {
    return this.request(`/repos/${this.owner}/${this.repo}/issues/${issueNumber}/comments`, {
      body: { body },
      method: "POST",
    });
  }
  closeIssue(issueNumber: number, stateReason: "completed" | "not_planned") {
    return this.request(`/repos/${this.owner}/${this.repo}/issues/${issueNumber}`, {
      body: { state: "closed", state_reason: stateReason },
      method: "PATCH",
    });
  }
  private async request<T = unknown>(
    apiPath: string,
    options: { body?: unknown; method?: string } = {},
  ): Promise<T> {
    const res = await fetch(`https://api.github.com${apiPath}`, {
      body: options.body ? JSON.stringify(options.body) : undefined,
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${this.token}`,
        "content-type": "application/json",
        "user-agent": BOT_HEADERS["user-agent"],
        "x-github-api-version": "2022-11-28",
      },
      method: options.method ?? "GET",
    });
    if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }
}

async function git(cwd: string, args: string[]) {
  return (await execFileAsync("git", args, { cwd, encoding: "utf8", maxBuffer: 1024 * 1024 * 10 }))
    .stdout;
}

async function commitAndPush(repoRoot: string, pathsToAdd: string[], message: string) {
  await git(repoRoot, ["add", ...pathsToAdd]);
  if (!(await git(repoRoot, ["diff", "--cached", "--name-only"])).trim()) return "";
  await git(repoRoot, ["commit", "-m", message]);
  const sha = (await git(repoRoot, ["rev-parse", "--short", "HEAD"])).trim();
  await git(repoRoot, ["push", "origin", "HEAD:main"]);
  return sha;
}

async function readOwnFriendLink(): Promise<OwnFriendLink> {
  try {
    const rawYaml = await readFile(getFriendLinkYamlPath(resolveBlogPaths().appRoot), "utf8");
    const own = readFriendGroups(rawYaml)
      .flatMap((g) => g.link_list as unknown[])
      .map((item) =>
        typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {},
      )
      .find((item) => readString(item.name).toLowerCase() === WOODFISH_FRIEND_LINK.name);
    if (own) {
      return {
        name: readString(own.name) || WOODFISH_FRIEND_LINK.name,
        link: readString(own.link) || WOODFISH_FRIEND_LINK.link,
        avatar: readString(own.avatar) || WOODFISH_FRIEND_LINK.avatar,
        descr: readString(own.descr) || WOODFISH_FRIEND_LINK.descr,
      };
    }
  } catch {
    /* fallback */
  }
  return WOODFISH_FRIEND_LINK;
}

function createGitHubClient() {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  if (!token) throw new Error("GITHUB_TOKEN is required.");
  if (!repo || !repo.includes("/")) throw new Error("GITHUB_REPOSITORY must be owner/repo.");
  const [owner, name] = repo.split("/", 2) as [string, string];
  return new GitHubClient(token, owner, name);
}

async function reviewIssue(issue: GitHubIssue, github: GitHubClient) {
  const parsed = parseFriendLinkIssueBody(issue.body ?? "");
  if (!parsed) {
    await github.addComment(
      issue.number,
      `${MARKERS.rejected}\n到检验时间啦，但这个 issue 里的友链信息不完整，暂时无法自动处理。本 issue 先关闭，可以补齐信息后重新提交。`,
    );
    await github.closeIssue(issue.number, "not_planned");
    return;
  }
  const reciprocal = await verifyReciprocalLink(parsed.friendPageUrl, await readOwnFriendLink());
  if (reciprocal.indeterminate) {
    const comments = await github.listComments(issue.number);
    if (!comments.some((c) => c.body?.includes(MARKERS.retry))) {
      await github.addComment(
        issue.number,
        [
          MARKERS.retry,
          "本轮友链检测暂时无法完成，站点可能暂时不可访问或触发了访问保护。",
          "这个 issue 不会因为这次异常被关闭，机器人会在下一轮自动重试。",
          "",
          `检查地址：${reciprocal.checkedUrls.join(", ") || "未解析出有效地址"}`,
        ].join("\n\n"),
      );
    }
    return;
  }
  if (!reciprocal.found) {
    await github.addComment(
      issue.number,
      [
        MARKERS.rejected,
        "到检验时间啦，但暂时没有在你的站点检测到 woodfish 的友链。",
        "",
        `我检查过你填写的友链页链接：${reciprocal.checkedUrls.join(", ") || parsed.friendPageUrl}`,
        "",
        "如果你的友链依赖客户端渲染或滚动懒加载，本机器人会先抓取 HTML，再尝试用浏览器加载并滚动页面；仍检测不到时再视为没有反链。",
        "",
        "本 issue 先关闭；加好反链后欢迎重新提交。",
      ].join("\n"),
    );
    await github.closeIssue(issue.number, "not_planned");
    return;
  }

  const paths = resolveBlogPaths();
  const linkPath = getFriendLinkYamlPath(paths.appRoot);
  const merged = mergeFriendLinkIntoYaml(await readFile(linkPath, "utf8"), parsed);
  if (merged.changed) {
    await writeFile(linkPath, merged.content, "utf8");
    await syncFriendLinksJson({ repoRoot: paths.repoRoot });
  }
  const commitSha = await commitAndPush(
    paths.repoRoot,
    [
      "apps/blog/content/source/blog/source/_data/link.yml",
      "apps/blog/src/generated/friends.json",
      "apps/blog/public/remote-assets",
    ],
    `feat(blog): add friend link ${parsed.siteName} (#${issue.number})`,
  );
  await github.addComment(
    issue.number,
    [
      MARKERS.accepted,
      "检测到你已经加入 woodfish 友链，申请已自动通过。",
      commitSha ? `已提交到 main：${commitSha}` : "友链数据之前已经存在，这次没有产生新的提交。",
    ].join("\n\n"),
  );
  await github.closeIssue(issue.number, "completed");
}

async function auditExistingFriendLinks() {
  const paths = resolveBlogPaths();
  const linkPath = getFriendLinkYamlPath(paths.appRoot);
  const statusPath = getFriendLinkStatusPath(linkPath);
  const friends = readFriendLinksFromYaml(await readFile(linkPath, "utf8"));
  const currentOffline = await readFriendLinkStatus(statusPath);
  const currentSet = new Set(friends.map((f) => normalizeFriendLinkUrl(f.link)));
  const byLink = new Map(friends.map((f) => [normalizeFriendLinkUrl(f.link), f.name]));

  const offline = await collectOfflineFriendLinks(friends, {
    excludeLinks: [(await readOwnFriendLink()).link],
    checkLink: async (url) => {
      const result = await checkFriendLinkAvailability(url);
      const name = byLink.get(normalizeFriendLinkUrl(url)) ?? url;
      console.log(
        result.available
          ? `Friend link available: ${name}`
          : `Friend link unavailable: ${name} (${result.error ?? "unknown error"})`,
      );
      return result;
    },
  });
  const prev = [...currentOffline].filter((l) => currentSet.has(l)).sort();
  if (prev.length === offline.length && prev.every((v, i) => v === offline[i])) {
    console.log(`Friend link availability unchanged (${offline.length} offline).`);
    return;
  }
  await writeFriendLinkStatus(statusPath, offline);
  await syncFriendLinksJson({ repoRoot: paths.repoRoot });
  const sha = await commitAndPush(
    paths.repoRoot,
    [
      "apps/blog/content/source/blog/source/_data/friend-link-status.json",
      "apps/blog/src/generated/friends.json",
      "apps/blog/public/remote-assets",
    ],
    "chore(blog): refresh friend link availability",
  );
  console.log(
    `Updated friend link availability: ${offline.length} offline${sha ? ` (${sha})` : ""}.`,
  );
}

export async function runFriendLinkBotCli(argv: string[]) {
  const [mode] = argv;
  if (mode === "opened") {
    const eventPath = process.env.GITHUB_EVENT_PATH;
    const issue = eventPath
      ? ((JSON.parse(await readFile(eventPath, "utf8")) as { issue?: GitHubIssue }).issue ?? null)
      : null;
    if (!issue || !issue.title.startsWith(FRIEND_LINK_TITLE_PREFIX)) return 0;
    const github = createGitHubClient();
    if (!(await github.listComments(issue.number)).some((c) => c.body?.includes(MARKERS.initial))) {
      await github.addComment(
        issue.number,
        buildInitialFriendLinkComment(await readOwnFriendLink()),
      );
    }
    return 0;
  }
  if (mode === "review") {
    const github = createGitHubClient();
    const now = new Date();
    for (const issue of await github.listOpenFriendIssues()) {
      if (shouldReviewIssue(issue.created_at, now)) await reviewIssue(issue, github);
    }
    await auditExistingFriendLinks();
    return 0;
  }
  console.error("usage: friend-link-bot <opened|review>");
  return 2;
}

const currentFile = fileURLToPath(import.meta.url);
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedFile && path.resolve(currentFile) === invokedFile) {
  runFriendLinkBotCli(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
