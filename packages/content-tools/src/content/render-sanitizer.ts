import DOMPurify from "isomorphic-dompurify";

const safeColor = /^(?:#[\da-f]{3,8}|(?:rgb|hsl)a?\([\d.,%\s]+\)|[a-z]+)$/i;
const safeDimension = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:ex|em|rem|px|%)?$/;
const safeFragmentClass =
  /^(?:MathJax|shiki|shiki-themes|github-light|github-dark|line|render-math(?:--block|-error)?|language-[\w+#.-]+)$/;
const safeColorStyleKey = /^(?:color|background-color|fill|stroke|--shiki-(?:light|dark)(?:-bg)?)$/;
const safeDimensionStyleKey =
  /^(?:vertical-align|width|height|min-width|min-height|stroke-width|font-size)$/;
const safeFontStyleKey =
  /^(?:(?:--shiki-(?:light|dark)-)?font-(?:style|weight)|(?:--shiki-(?:light|dark)-)?text-decoration)$/;
const safeFontStyleVal = /^(?:normal|italic|bold|none|underline|line-through|[1-9]00)$/;

const FRAGMENT_CONFIG = {
  RETURN_DOM: true as const,
  ALLOWED_TAGS: [
    "pre",
    "code",
    "span",
    "div",
    "mjx-container",
    "mjx-assistive-mml",
    "svg",
    "g",
    "path",
    "defs",
    "use",
    "rect",
    "line",
    "polygon",
    "polyline",
    "text",
    "tspan",
    "math",
    "mrow",
    "mi",
    "mo",
    "mn",
    "mtext",
    "mfrac",
    "msqrt",
    "mroot",
    "msub",
    "msup",
    "msubsup",
    "munder",
    "mover",
    "munderover",
    "mtable",
    "mtr",
    "mtd",
    "mspace",
    "mpadded",
    "mstyle",
    "menclose",
    "mmultiscripts",
    "mprescripts",
    "none",
    "semantics",
    "annotation",
  ],
  ALLOWED_ATTR: [
    "class",
    "style",
    "data-language",
    "title",
    "role",
    "aria-hidden",
    "aria-label",
    "focusable",
    "xmlns",
    "width",
    "height",
    "viewBox",
    "preserveAspectRatio",
    "x",
    "y",
    "x1",
    "x2",
    "y1",
    "y2",
    "d",
    "points",
    "fill",
    "stroke",
    "stroke-width",
    "transform",
    "font-size",
    "font-family",
    "text-anchor",
    "display",
    "mathvariant",
    "mathsize",
    "stretchy",
    "fence",
    "separator",
    "accent",
    "accentunder",
    "columnalign",
    "rowspacing",
    "columnspacing",
    "rowalign",
    "lspace",
    "rspace",
    "encoding",
  ],
  ALLOW_DATA_ATTR: false,
};

const ARTICLE_CONFIG = {
  RETURN_DOM: true as const,
  ALLOWED_TAGS: [
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "p",
    "br",
    "hr",
    "ul",
    "ol",
    "li",
    "blockquote",
    "pre",
    "code",
    "strong",
    "em",
    "del",
    "s",
    "mark",
    "sup",
    "sub",
    "a",
    "img",
    "figure",
    "figcaption",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "div",
    "span",
    "details",
    "summary",
  ],
  ALLOWED_ATTR: [
    "href",
    "src",
    "alt",
    "title",
    "class",
    "id",
    "loading",
    "decoding",
    "target",
    "rel",
    "width",
    "height",
    "colspan",
    "rowspan",
  ],
  ALLOW_DATA_ATTR: false,
};

const fragmentCache = new Map<string, string>();
const MAX_FRAGMENT_CACHE = 4096;

/** Only renderer-owned fragments may retain SVG/MathML and presentation styles. */
export function sanitizeRenderedFragment(html: string): string {
  const cached = fragmentCache.get(html);
  if (cached !== undefined) return cached;

  const root = DOMPurify.sanitize(html, FRAGMENT_CONFIG) as HTMLElement;
  for (const node of root.querySelectorAll("*")) {
    if (node.hasAttribute("class")) {
      node.setAttribute(
        "class",
        node
          .getAttribute("class")!
          .split(/\s+/)
          .filter((name) => safeFragmentClass.test(name))
          .join(" "),
      );
    }
    for (const name of ["fill", "stroke"]) {
      const value = node.getAttribute(name);
      if (value && !safeColor.test(value)) node.removeAttribute(name);
    }
    const style = node.getAttribute("style");
    if (!style) continue;
    const allowed: string[] = [];
    for (const declaration of style.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const key = declaration.slice(0, colon).trim();
      const value = declaration.slice(colon + 1).trim();
      if (
        (safeColorStyleKey.test(key) && safeColor.test(value)) ||
        (safeDimensionStyleKey.test(key) && safeDimension.test(value)) ||
        (safeFontStyleKey.test(key) && safeFontStyleVal.test(value))
      ) {
        allowed.push(`${key}:${value}`);
      }
    }
    if (allowed.length) node.setAttribute("style", allowed.join(";"));
    else node.removeAttribute("style");
  }

  const output = root.innerHTML;
  if (fragmentCache.size >= MAX_FRAGMENT_CACHE) fragmentCache.clear();
  fragmentCache.set(html, output);
  return output;
}

function mergeBlankLinkRel(existing: string | null): string {
  const tokens = (existing ?? "").trim().split(/\s+/).filter(Boolean);
  const seen = new Set(tokens.map((token) => token.toLowerCase()));
  for (const req of ["noopener", "noreferrer"]) {
    if (!seen.has(req)) {
      tokens.push(req);
      seen.add(req);
    }
  }
  return tokens.join(" ");
}

export function sanitizeArticleHtml(rawHtml: string) {
  const root = DOMPurify.sanitize(rawHtml, ARTICLE_CONFIG) as HTMLElement;
  for (const link of root.querySelectorAll("a[target]")) {
    if (link.getAttribute("target")?.trim().toLowerCase() === "_blank") {
      link.setAttribute("rel", mergeBlankLinkRel(link.getAttribute("rel")));
    }
  }
  return root.innerHTML;
}
