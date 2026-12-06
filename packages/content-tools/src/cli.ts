#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { generateContent } from "./generate-content.js";
import { migrateImages } from "./migrate.js";
import { optimizeImages } from "./optimize-images.js";
import { resolveBlogPaths, resolveDefaultRepoRoot, type BlogPathOverrides } from "./paths.js";
import { scanImageUrls, summarizeFindings, toCsvReport, toMarkdownReport } from "./report.js";
import { verifyDist } from "./verify-dist.js";

function getFlagValue(args: string[], ...names: string[]) {
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]!;
    for (const name of names) {
      if (token === name && i + 1 < args.length) return args[i + 1]!;
      if (token.startsWith(`${name}=`)) return token.slice(name.length + 1);
    }
  }
  return "";
}

function parsePathFlags(args: string[]) {
  const paths: BlogPathOverrides = { repoRoot: resolveDefaultRepoRoot() };
  const map: Record<string, keyof BlogPathOverrides> = {
    "--repo-root": "repoRoot",
    "--app-root": "appRoot",
    "--public-root": "publicRoot",
    "--generated-root": "generatedRoot",
    "--content-root": "contentRoot",
  };
  for (const [flag, key] of Object.entries(map)) {
    const value = getFlagValue(args, flag);
    if (value) paths[key] = value;
  }
  if (paths.repoRoot) paths.repoRoot = path.resolve(paths.repoRoot);
  return { paths, rest: args };
}

function resolveFromRepo(repoRoot: string | undefined, value: string) {
  if (!value || path.isAbsolute(value)) return value;
  return path.resolve(repoRoot ?? resolveDefaultRepoRoot(), value);
}

const HELP_TEXT = `woodfish-content

commands:
  woodfish-content generate [--reuse-assets] [--no-cache] [--site-base-path /] [--repo-root path] [--app-root path] [--content-root path] [--public-root path] [--generated-root path]
  woodfish-content optimize-images [--repo-root path] [--app-root path] [--public-root path]
  woodfish-content verify-dist [--dist-dir path] [--base-path /] [--repo-root path] [--app-root path]
  woodfish-content image-report [--content-root path] [--format markdown|json|csv] [--output file] [--repo-root path]
  woodfish-content migrate-images [--dry-run|--write] [--content-root path] [--manifest file] [--endpoint url] [--token value] [--include-external] [--repo-root path]
`;

async function runGenerate(args: string[]) {
  const { paths, rest } = parsePathFlags(args);
  const appPaths = resolveBlogPaths(paths);
  const result = await generateContent({
    ...paths,
    reuseGeneratedAssets: rest.includes("--reuse-assets"),
    noCache: rest.includes("--no-cache"),
    siteBasePath:
      getFlagValue(rest, "--site-base-path", "--base-path") || process.env.CONTENT_BASE_PATH,
  });
  console.log(`Generated ${result.postCount} posts into ${result.generatedRoot}`);
  console.log(`public root: ${appPaths.publicRoot}`);
  console.log(
    `Rendering warnings: ${result.renderWarningCount}; report: ${result.renderDiagnosticsPath}`,
  );
  return 0;
}

async function runOptimizeImages(args: string[]) {
  const { paths } = parsePathFlags(args);
  const result = await optimizeImages(paths);
  console.log(result.summaryLine);
  for (const failed of result.failed) {
    console.warn(`[images] failed ${failed.filePath}: ${failed.errorMessage ?? "unknown error"}`);
  }
  return 0;
}

async function runVerifyDist(args: string[]) {
  const { paths, rest } = parsePathFlags(args);
  const appPaths = resolveBlogPaths(paths);
  const distDirRaw = getFlagValue(rest, "--dist-dir", "--output-root");
  const distDir = distDirRaw
    ? resolveFromRepo(paths.repoRoot, distDirRaw)
    : path.join(appPaths.appRoot, "dist");
  const basePath = getFlagValue(rest, "--base-path") || process.env.VITE_BASE_PATH || "/";
  const result = await verifyDist(distDir, basePath);
  console.log(
    `dist ok: base=${result.basePath}, assets=${result.assetRefs.length}, manifest=${result.manifestRefs[0]}`,
  );
  return 0;
}

async function runImageReport(args: string[]) {
  const { paths, rest } = parsePathFlags(args);
  const rawFormat = getFlagValue(rest, "--format", "-f");
  const format = rawFormat === "json" || rawFormat === "csv" ? rawFormat : "markdown";
  const contentRootRaw = getFlagValue(rest, "--content-root");
  const contentRoot = contentRootRaw
    ? resolveFromRepo(paths.repoRoot, contentRootRaw)
    : resolveBlogPaths(paths).contentRoot;
  const outputPath = getFlagValue(rest, "--output", "-o");

  const findings = await scanImageUrls(contentRoot);
  const output =
    format === "json"
      ? JSON.stringify({ summary: summarizeFindings(findings), findings }, null, 2)
      : format === "csv"
        ? toCsvReport(findings)
        : toMarkdownReport(findings);

  if (outputPath) {
    const finalPath = resolveFromRepo(paths.repoRoot, outputPath);
    await mkdir(path.dirname(finalPath), { recursive: true });
    await writeFile(finalPath, output, "utf8");
    console.log(`report written: ${finalPath}`);
  } else {
    console.log(output);
  }
  return 0;
}

async function runMigrateImages(args: string[]) {
  const { paths, rest } = parsePathFlags(args);
  const appPaths = resolveBlogPaths(paths);
  const contentRootRaw = getFlagValue(rest, "--content-root");
  const mode: "dry-run" | "write" = rest.includes("--write") ? "write" : "dry-run";
  const result = await migrateImages({
    contentRoot: contentRootRaw
      ? resolveFromRepo(paths.repoRoot, contentRootRaw)
      : appPaths.contentRoot,
    endpoint: (getFlagValue(rest, "--endpoint") || process.env.MUYU_ENDPOINT || "").trim(),
    includeExternal: rest.includes("--include-external"),
    manifestPath: resolveFromRepo(
      paths.repoRoot,
      getFlagValue(rest, "--manifest") || "docs/muyu-image-migration-manifest.json",
    ),
    mode,
    source: (getFlagValue(rest, "--source") || "migration").trim() || "migration",
    token: (getFlagValue(rest, "--token") || process.env.MUYU_TOKEN || "").trim(),
  });
  console.log(JSON.stringify(result.summary, null, 2));
  console.log(`manifest written: ${result.manifestPath}`);
  return mode === "write" && result.summary.failedCount > 0 ? 1 : 0;
}

const COMMANDS: Record<string, (args: string[]) => Promise<number>> = {
  generate: runGenerate,
  "optimize-images": runOptimizeImages,
  "verify-dist": runVerifyDist,
  "image-report": runImageReport,
  "migrate-images": runMigrateImages,
};

export async function runCli(argv: string[]) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h" || command === "help") {
    console.log(HELP_TEXT);
    return 0;
  }
  const handler = COMMANDS[command];
  if (handler) return handler(rest);
  console.error(`unknown command: ${command}`);
  console.log(HELP_TEXT);
  return 2;
}

const currentFile = fileURLToPath(import.meta.url);
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedFile && path.resolve(currentFile) === invokedFile) {
  runCli(process.argv.slice(2)).then((code) => process.exit(code));
}
