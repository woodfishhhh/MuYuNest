import { randomUUID } from "node:crypto";
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import markdownItAnchor from "markdown-it-anchor";
import GithubSlugger from "github-slugger";
import mathjax from "markdown-it-mathjax3";
import cjkFriendly from "markdown-it-cjk-friendly";
import { fromHighlighter } from "@shikijs/markdown-it";
import {
  bundledLanguages,
  bundledLanguagesAlias,
  createHighlighter,
  type BundledLanguage,
  type Highlighter,
} from "shiki";
import { sanitizeArticleHtml, sanitizeRenderedFragment } from "./render-sanitizer.js";
import type { GeneratedTocItem } from "./build-site-content.js";

export interface RenderDiagnostic {
  sourceFile: string;
  slug: string;
  line: number;
  formula: string;
  message: string;
}

interface RenderContext {
  sourceFile?: string;
  slug?: string;
  lineOffset?: number;
}

interface RenderEnv {
  context: RenderContext;
  diagnostics: RenderDiagnostic[];
  mathSources: { tex: string; block: boolean }[];
  fragments: Map<string, string>;
  prefix: string;
}

let highlighterPromise: Promise<Highlighter> | null = null;
function getHighlighter() {
  return (highlighterPromise ??= createHighlighter({
    themes: ["github-light", "github-dark"],
    langs: [],
  }));
}
const languageLoads = new Map<string, Promise<unknown>>();
const MD_OPTIONS = { html: true, linkify: true, breaks: false, typographer: false };
const MATHJAX_OPTIONS = {
  tex: {
    packages: [
      "base",
      "ams",
      "newcommand",
      "boldsymbol",
      "mathtools",
      "cases",
      "cancel",
      "color",
      "unicode",
      "extpfeil",
      "textmacros",
    ],
    maxMacros: 1000,
    maxBuffer: 20 * 1024,
    formatError: (_jax: unknown, error: Error) => {
      throw error;
    },
  },
  svg: { fontCache: "none" },
};
const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => HTML_ESCAPE_MAP[char]!);
const CUSTOM_TEX_MACRO_RE = /\\(?:re)?newcommand\b|\\def\b/;

function applyPlugin(md: MarkdownIt, plugin: unknown, config?: unknown) {
  (plugin as (instance: MarkdownIt, options?: unknown) => void)(md, config);
  return md;
}

function languageOf(info: string) {
  const name = info.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (name === "" || name === "text" || name === "plaintext" || name === "txt") return "text";
  return name in bundledLanguages || name in bundledLanguagesAlias ? name : "text";
}

// Reusable legacy parser with a resettable slugger (eliminates 106 MarkdownIt instantiations per build).
let activeLegacySlugger = new GithubSlugger();
const legacyMd = applyPlugin(new MarkdownIt(MD_OPTIONS), markdownItAnchor, {
  level: [2, 3, 4],
  tabIndex: false,
  getTokensText: (tokens: Token[]) =>
    tokens
      .filter((token) => token.type !== "image")
      .map((token) => token.content.replace(/<[^>]+>/g, ""))
      .join(""),
  slugify: (text: string) =>
    activeLegacySlugger.slug(
      text
        .replace(/<[^>]+>/g, "")
        .replace(/[&+]/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    ),
});

/** The legacy parser owns anchors: adding math tokens must not change shared URLs. */
export function legacyHeadings(markdown: string) {
  activeLegacySlugger = new GithubSlugger();
  const tokens = legacyMd.parse(markdown, {});
  const headings = new Map<number, GeneratedTocItem>();
  tokens.forEach((token, index) => {
    if (token.type !== "heading_open" || !token.attrGet("id")) return;
    const text = (tokens[index + 1]?.children ?? [])
      .filter((child) => child.type !== "image")
      .map((child) => child.content.replace(/<[^>]+>/g, ""))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    headings.set(token.map![0], {
      id: token.attrGet("id")!,
      level: Number(token.tag.slice(1)) as 2 | 3 | 4,
      text,
    });
  });
  return { headings, tokens };
}

function protectFragment(env: RenderEnv, html: string, block = false) {
  const tag = block ? "div" : "span";
  const marker = `<${tag} id="${env.prefix}${env.fragments.size}"></${tag}>`;
  env.fragments.set(marker, sanitizeRenderedFragment(html));
  return marker;
}

function finishHtml(env: RenderEnv, html: string) {
  const sanitized = sanitizeArticleHtml(html);
  if (env.fragments.size === 0) return sanitized;
  // Single-pass restoration avoids O(fragments * htmlLength) repeated full-string scans.
  const escapedPrefix = env.prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const markerRe = new RegExp(`<(?:div|span) id="${escapedPrefix}\\d+"></(?:div|span)>`, "g");
  return sanitized.replace(markerRe, (match) => env.fragments.get(match) ?? match);
}

function createRenderMarkdownIt(highlighter: Highlighter) {
  const md = new MarkdownIt(MD_OPTIONS);
  applyPlugin(md, cjkFriendly);
  applyPlugin(
    md,
    fromHighlighter(highlighter, {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      trimEndingNewline: false,
    }),
  );
  applyPlugin(md, mathjax, MATHJAX_OPTIONS);

  for (const type of ["math_inline", "math_block"]) {
    const baseRender = md.renderer.rules[type]!;
    md.renderer.rules[type] = (tokens, index, renderOptions, rawEnv, renderer) => {
      const env = rawEnv as RenderEnv;
      const token = tokens[index];
      if (token.meta?.renderedMarker) return token.meta.renderedMarker;
      const block = type === "math_block";
      env.mathSources.push({ tex: token.content, block });
      let html: string;
      try {
        const output = baseRender(tokens, index, renderOptions, rawEnv, renderer);
        const error = /data-mjx-error="([^"]+)"/.exec(output);
        if (error) throw new Error(error[1]);
        html = `<${block ? "div" : "span"} class="render-math${block ? " render-math--block" : ""}">${output}</${block ? "div" : "span"}>`;
      } catch (error) {
        env.diagnostics.push({
          sourceFile: env.context.sourceFile ?? "",
          slug: env.context.slug ?? "",
          line: (token.meta?.sourceLine ?? 0) + (env.context.lineOffset ?? 0) + 1,
          formula: token.content,
          message:
            error && typeof error === "object" && "message" in error
              ? String(error.message)
              : String(error),
        });
        const raw = `${token.markup}${token.content}${token.markup}`;
        html = `<${block ? "div" : "span"} class="render-math-error" role="note" title="公式无法解析，保留原式">${escapeHtml(raw)}</${block ? "div" : "span"}>`;
      }
      token.meta = { ...token.meta, renderedMarker: protectFragment(env, html, block) };
      return token.meta.renderedMarker;
    };
  }

  const baseRenderFence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (tokens, index, renderOptions, rawEnv, renderer) => {
    const env = rawEnv as RenderEnv;
    const token = tokens[index];
    const parts = token.info.trim().split(/\s+/);
    const label = parts[0] || "text";
    const originalInfo = token.info;
    token.info = [languageOf(originalInfo), ...parts.slice(1)].join(" ");
    try {
      const html = baseRenderFence(tokens, index, renderOptions, rawEnv, renderer).replace(
        "<pre ",
        `<pre data-language="${escapeHtml(label)}" `,
      );
      return protectFragment(env, html, true);
    } finally {
      token.info = originalInfo;
    }
  };

  return md;
}

let sharedRenderMd: MarkdownIt | null = null;

export async function renderArticleMarkdown(markdown: string, context: RenderContext = {}) {
  const { headings: oldHeadings, tokens: oldTokens } = legacyHeadings(markdown);
  const highlighter = await getHighlighter();

  // Load any missing fence languages in parallel.
  const loadedLangs = new Set(highlighter.getLoadedLanguages());
  const pendingLoads: Promise<unknown>[] = [];
  for (const token of oldTokens) {
    if (token.type !== "fence") continue;
    const language = languageOf(token.info);
    if (language === "text" || loadedLangs.has(language)) continue;
    loadedLangs.add(language);
    let load = languageLoads.get(language);
    if (!load) {
      load = highlighter.loadLanguage(language as BundledLanguage);
      languageLoads.set(language, load);
    }
    pendingLoads.push(load);
  }
  if (pendingLoads.length > 0) await Promise.all(pendingLoads);

  // Reuse the singleton MathJax + Shiki MarkdownIt unless custom TeX macros require isolation.
  const md = CUSTOM_TEX_MACRO_RE.test(markdown)
    ? createRenderMarkdownIt(highlighter)
    : (sharedRenderMd ??= createRenderMarkdownIt(highlighter));

  const env: RenderEnv = {
    context,
    diagnostics: [],
    mathSources: [],
    fragments: new Map<string, string>(),
    prefix: `render-${randomUUID()}-`,
  };

  const tokens = md.parse(markdown, env);
  const toc: GeneratedTocItem[] = [];
  const headingTokens: { item: GeneratedTocItem; children: Token[] }[] = [];
  tokens.forEach((token, index) => {
    token.meta = { ...token.meta, sourceLine: token.map?.[0] ?? 0 };
    let cursor = 0;
    for (const child of token.children ?? []) {
      if (child.type !== "math_inline") continue;
      const start = token.content.indexOf(`$${child.content}$`, cursor);
      child.meta = {
        ...child.meta,
        sourceLine:
          (token.map?.[0] ?? 0) +
          (start >= 0 ? token.content.slice(0, start).split("\n").length - 1 : 0),
      };
      if (start >= 0) cursor = start + child.content.length + 2;
    }
    if (token.type !== "heading_open") return;
    const item = oldHeadings.get(token.map?.[0] ?? -1);
    if (!item) return;
    token.attrSet("id", item.id);
    toc.push(item);
    const children = tokens[index + 1]?.children ?? [];
    if (children.some((child) => child.type === "math_inline")) {
      headingTokens.push({ item, children });
    }
  });

  const rawHtml = md.renderer.render(tokens, md.options, env);
  for (const { item, children } of headingTokens) {
    item.html = finishHtml(
      env,
      md.renderer.renderInline(
        children.filter((token) => token.type !== "image"),
        md.options,
        env,
      ),
    ).replace(/<\/?a\b[^>]*>/gi, "");
  }

  return {
    html: finishHtml(env, rawHtml),
    toc,
    diagnostics: env.diagnostics,
    mathSources: env.mathSources,
  };
}
