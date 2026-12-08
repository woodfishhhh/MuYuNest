import { getBaseUrl } from "@/utils/base-url";

function normalizeBasePath(value: string | undefined) {
  if (!value) {
    return "/";
  }

  const normalized = value
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/^\/+|\/+$/g, "");
  return normalized ? `/${normalized}/` : "/";
}

function isHttpLikeUrl(value: string) {
  return /^(?:[a-z]+:)?\/\//i.test(value);
}

function hasBasePrefix(value: string, normalizedBasePath: string) {
  if (normalizedBasePath === "/") {
    return true;
  }

  return value === normalizedBasePath.slice(0, -1) || value.startsWith(normalizedBasePath);
}

function shouldPrefixRootRelativePath(value: string, normalizedBasePath: string) {
  return (
    value.startsWith("/") && !isHttpLikeUrl(value) && !hasBasePrefix(value, normalizedBasePath)
  );
}

function prefixWithBasePath(value: string, normalizedBasePath: string) {
  if (normalizedBasePath === "/") {
    return value;
  }

  return `${normalizedBasePath.slice(0, -1)}${value}`;
}

/**
 * Explicit allowlist of payload keys whose string values contain rendered HTML.
 * Plain-text fields (e.g. `title`, `excerpt`, `text`) may legitimately include
 * angle-bracket generics like `Array<T>` or `vector<int>` and must NEVER be
 * passed through DOMParser.
 */
const HTML_CONTENT_KEYS = new Set(["html"]);

function looksLikeHtmlFragment(value: string) {
  return value.includes("<") && value.includes(">");
}

function normalizeStandaloneString(value: string, normalizedBasePath: string) {
  if (!shouldPrefixRootRelativePath(value, normalizedBasePath)) {
    return value;
  }

  return prefixWithBasePath(value, normalizedBasePath);
}

function normalizeHtmlFragment(html: string, normalizedBasePath: string) {
  if (typeof DOMParser === "undefined") {
    return html;
  }

  const document = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const root = document.body;

  root.querySelectorAll("[src], [href], [poster]").forEach((element) => {
    for (const attributeName of ["src", "href", "poster"]) {
      const rawValue = element.getAttribute(attributeName);
      if (!rawValue || !shouldPrefixRootRelativePath(rawValue, normalizedBasePath)) {
        continue;
      }

      element.setAttribute(attributeName, prefixWithBasePath(rawValue, normalizedBasePath));
    }
  });

  return root.innerHTML;
}

function normalizeContentValue(
  value: unknown,
  normalizedBasePath: string,
  fieldKey?: string,
): unknown {
  if (typeof value === "string") {
    if (fieldKey !== undefined && HTML_CONTENT_KEYS.has(fieldKey) && looksLikeHtmlFragment(value)) {
      return normalizeHtmlFragment(value, normalizedBasePath);
    }

    return normalizeStandaloneString(value, normalizedBasePath);
  }

  if (Array.isArray(value)) {
    return value.map((item) => normalizeContentValue(item, normalizedBasePath));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        normalizeContentValue(nestedValue, normalizedBasePath, key),
      ]),
    );
  }

  return value;
}

export function normalizeContentPayload<T>(value: T, basePath?: string): T {
  const resolvedBasePath = basePath ?? getBaseUrl();
  const normalizedBasePath = normalizeBasePath(resolvedBasePath);
  // Production deploys at root "/" require no base-path prefixing; short-circuit
  // to avoid deep-cloning JSON payloads and running redundant DOMParser passes.
  if (normalizedBasePath === "/") {
    return value;
  }

  return normalizeContentValue(value, normalizedBasePath) as T;
}
