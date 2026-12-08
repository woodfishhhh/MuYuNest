import { mkdir, readdir, readFile, rm, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { buildSiteContent, type SiteContentBuildResult } from "./content/build-site-content.js";
import { buildRobotsTxt, buildRssXml, buildSitemapXml } from "./content/seo-artifacts.js";
import { resolveBlogPaths, type BlogPathOverrides } from "./paths.js";

export interface GenerateContentOptions extends BlogPathOverrides {
  reuseGeneratedAssets?: boolean;
  siteBasePath?: string;
  noCache?: boolean;
}

export interface GenerateContentResult {
  generatedRoot: string;
  postCount: number;
  publicRoot: string;
  renderDiagnosticsPath: string;
  renderWarningCount: number;
}

export async function generateContent(
  options: GenerateContentOptions = {},
): Promise<GenerateContentResult> {
  const paths = resolveBlogPaths(options);
  const generatedPostsRoot = path.join(paths.generatedRoot, "posts");
  const siteBasePath = options.siteBasePath;
  const reuseGeneratedAssets = options.reuseGeneratedAssets ?? false;
  const useCache = !options.noCache && process.env.WOODFISH_CONTENT_NO_CACHE !== "1";

  await Promise.all([
    mkdir(generatedPostsRoot, { recursive: true }),
    mkdir(path.join(paths.publicRoot, "remote-assets"), { recursive: true }),
    ...(!reuseGeneratedAssets
      ? [
          rm(path.join(paths.publicRoot, "content-assets"), { force: true, recursive: true }),
          rm(path.join(paths.publicRoot, "imported-assets"), { force: true, recursive: true }),
        ]
      : []),
  ]);

  const cacheFilePath = useCache
    ? path.join(
        paths.repoRoot,
        "node_modules",
        ".cache",
        "woodfish-content",
        "render-cache-v1.json",
      )
    : undefined;

  const siteContent = await buildSiteContent({
    contentRoot: paths.contentRoot,
    sourceProjectRoot: paths.appRoot,
    targetPublicDir: paths.publicRoot,
    siteBasePath,
    reuseGeneratedAssets,
    cacheFilePath,
  });

  const renderDiagnosticsPath = path.join(paths.generatedRoot, "render-diagnostics.json");
  const expectedPostFiles = new Set(
    Object.keys(siteContent.postsBySlug).map((slug) => `${slug}.json`),
  );
  const existingPostFiles = await readdir(generatedPostsRoot).catch(() => []);

  await Promise.all([
    writeJsonIfChanged(renderDiagnosticsPath, {
      postCount: siteContent.postIndex.length,
      errors: siteContent.renderDiagnostics,
    }),
    writeJsonIfChanged(path.join(paths.publicRoot, "post-index.json"), siteContent.postIndex),
    writeJsonIfChanged(path.join(paths.publicRoot, "post-search.json"), siteContent.postSearch),
    writeTextIfChanged(path.join(paths.publicRoot, "robots.txt"), buildRobotsTxt({ siteBasePath })),
    writeTextIfChanged(
      path.join(paths.publicRoot, "sitemap.xml"),
      buildSitemapXml(siteContent.postIndex, { siteBasePath }),
    ),
    writeTextIfChanged(
      path.join(paths.publicRoot, "rss.xml"),
      buildRssXml(siteContent.postIndex, { siteBasePath }),
    ),
    rm(path.join(paths.generatedRoot, "post-index.json"), { force: true }),
    rm(path.join(paths.generatedRoot, "post-search.json"), { force: true }),
    writeJsonIfChanged(path.join(paths.generatedRoot, "author.json"), siteContent.author),
    writeJsonIfChanged(path.join(paths.generatedRoot, "friends.json"), siteContent.friendLinks),
    ...existingPostFiles
      .filter((name) => !expectedPostFiles.has(name))
      .map((name) => rm(path.join(generatedPostsRoot, name), { force: true, recursive: true })),
    ...Object.entries(siteContent.postsBySlug).map(([slug, article]) =>
      writeJsonIfChanged(path.join(generatedPostsRoot, `${slug}.json`), article),
    ),
  ]);

  await pruneUnusedRemoteAssets(paths.publicRoot, siteContent);

  return {
    renderDiagnosticsPath,
    renderWarningCount: siteContent.renderDiagnostics.length,
    generatedRoot: paths.generatedRoot,
    postCount: siteContent.postIndex.length,
    publicRoot: paths.publicRoot,
  };
}

async function writeJsonIfChanged(filePath: string, value: unknown) {
  return writeTextIfChanged(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

async function writeTextIfChanged(filePath: string, nextContent: string) {
  try {
    const existing = await readFile(filePath, "utf8");
    if (existing === nextContent) return;
  } catch {
    await mkdir(path.dirname(filePath), { recursive: true });
  }
  await writeFile(filePath, nextContent, "utf8");
}

async function pruneUnusedRemoteAssets(publicRoot: string, siteContent: SiteContentBuildResult) {
  const remoteAssetsRoot = path.join(publicRoot, "remote-assets");
  const referencedAssets = collectReferencedRemoteAssetFileNames(siteContent);
  const entries = await readdir(remoteAssetsRoot, { withFileTypes: true });
  await Promise.all(
    entries
      .filter((entry) => entry.isFile() && !referencedAssets.has(entry.name))
      .map((entry) => unlink(path.join(remoteAssetsRoot, entry.name))),
  );
}

const REMOTE_ASSET_RE = /remote-assets\/([A-Za-z0-9._-]+)/g;

function scanRemoteAssets(text: string | null | undefined, target: Set<string>) {
  if (!text || !text.includes("remote-assets/")) return;
  for (const match of text.matchAll(REMOTE_ASSET_RE)) {
    if (match[1]) target.add(match[1]);
  }
}

function collectReferencedRemoteAssetFileNames(siteContent: SiteContentBuildResult) {
  const referenced = new Set<string>();
  for (const article of Object.values(siteContent.postsBySlug)) {
    scanRemoteAssets(article.coverImage, referenced);
    scanRemoteAssets(article.html, referenced);
  }
  scanRemoteAssets(siteContent.author.heroImage, referenced);
  for (const skill of siteContent.author.skills) scanRemoteAssets(skill.img, referenced);
  for (const friend of siteContent.friendLinks) scanRemoteAssets(friend.avatar, referenced);
  return referenced;
}
