import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const webSrcRoot = fileURLToPath(new URL("../src", import.meta.url));
const blogSrcRoot = fileURLToPath(new URL("../../blog/src", import.meta.url));
const EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".mjs",
  ".vue",
  ".json",
  ".css",
  "/index.ts",
  "/index.js",
];

function resolveInRoot(root: string, rel: string): string | null {
  for (const ext of EXTENSIONS) {
    const candidate = path.join(root, `${rel}${ext}`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

export function blogSharedSource(): Plugin {
  return {
    name: "blog-shared-source",
    enforce: "pre",
    resolveId(source) {
      let raw = source;
      let roots: string[] | null = null;
      if (raw.startsWith("@blog/")) {
        raw = raw.slice("@blog/".length);
        roots = [blogSrcRoot];
      } else if (raw.startsWith("@/") || raw.startsWith("~/")) {
        raw = raw.slice(2);
        roots = [webSrcRoot, blogSrcRoot];
      } else {
        return null;
      }

      const queryIndex = raw.indexOf("?");
      const rel = queryIndex >= 0 ? raw.slice(0, queryIndex) : raw;
      const query = queryIndex >= 0 ? raw.slice(queryIndex) : "";

      for (const root of roots) {
        const hit = resolveInRoot(root, rel);
        if (hit) return `${hit.split(path.sep).join("/")}${query}`;
      }
      return null;
    },
  };
}
