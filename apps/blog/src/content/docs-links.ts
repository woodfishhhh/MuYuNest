import { findDocsPlacement, type DocsTopic } from "./docs-navigation";
import { getBaseUrl } from "@/utils/base-url";

/** Resolve authored course links using the current series before global aliases. */
export function normalizeDocsLinks(html: string, currentSlug: string, topics: DocsTopic[]) {
  // Fast-path: skip full DOMParser + innerHTML serialization when no candidate links exist.
  if (!html.includes(".md") && !html.includes("blog.woodfish.site/posts/")) return html;

  const doc = new DOMParser().parseFromString(html, "text/html");
  const local = findDocsPlacement(topics, currentSlug)?.group.posts ?? [];
  const all = topics.flatMap((topic) => topic.groups.flatMap((group) => group.posts));
  const base = getBaseUrl();
  const baseNoTrail = base.replace(/\/$/, "");

  for (const link of doc.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const href = link.getAttribute("href")!;
    if (/^https:\/\/blog\.woodfish\.site\/posts\//i.test(href)) {
      const url = new URL(href);
      link.setAttribute("href", `${baseNoTrail}${url.pathname}${url.search}${url.hash}`);
      continue;
    }
    if (/^(?:[a-z]+:|\/\/|#)/i.test(href)) continue;
    const rawPath = href.split(/[?#]/)[0];
    if (!rawPath.endsWith(".md")) continue;
    let alias = "";
    try {
      alias = decodeURIComponent(rawPath.split("/").pop()!.slice(0, -3));
    } catch {
      continue;
    }
    const matchIn = (posts: typeof all) =>
      posts.filter((post) => post.aliases.includes(alias) || post.title === alias);
    const nearby = matchIn(local);
    const candidates = nearby.length === 1 ? nearby : matchIn(all);
    if (candidates.length !== 1) continue;
    const hash = href.includes("#") ? href.slice(href.indexOf("#")) : "";
    link.setAttribute("href", `${base}posts/${candidates[0].canonicalSlug}${hash}`);
  }
  return doc.body.innerHTML;
}
