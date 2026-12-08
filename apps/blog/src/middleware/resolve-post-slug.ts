/**
 * resolve-post-slug.ts
 *
 * Replaces the router beforeEnter guard on the /posts/:slug route.
 * For non-canonical/aliased slugs, resolves and redirects to the canonical URL.
 * For canonical-shaped slugs, kicks off the direct article fetch immediately
 * without blocking navigation on `post-index.json` (eliminating the serial waterfall).
 */
import { isDirectArticleSlug, loadPostArticle, resolvePostSlug } from "@/content/posts";
import { sanitizeSlug } from "@/utils/input-validator";

export default defineNuxtRouteMiddleware(async (to) => {
  const rawSlug = "slug" in to.params ? to.params.slug : "";
  const incomingSlug = sanitizeSlug(String(rawSlug ?? ""));
  if (!incomingSlug) return;

  if (isDirectArticleSlug(incomingSlug)) {
    void loadPostArticle(incomingSlug).catch(() => undefined);
    return;
  }

  const canonicalSlug = await resolvePostSlug(incomingSlug).catch(() => null);
  if (canonicalSlug && canonicalSlug !== incomingSlug) {
    return navigateTo({
      name: "post",
      params: { slug: canonicalSlug },
      query: to.query,
      hash: to.hash,
      replace: true,
    });
  }
});
