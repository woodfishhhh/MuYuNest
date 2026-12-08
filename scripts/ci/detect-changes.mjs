import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const ZERO_SHA = "0000000000000000000000000000000000000000";

export const TARGET_IMPORTERS = Object.freeze({
  blogDeploy: [".", "apps/blog", "packages/content-tools"],
  blogWeb: [".", "apps/blog-web", "packages/content-tools"],
  contract: [".", "packages/api-contract", "packages/content-tools"],
  imageBed: [".", "apps/image-bed-api", "apps/image-bed-web", "packages/shared"],
  uploadCli: [".", "packages/upload-cli", "packages/shared"],
});

const SHARED_SSH_DEPLOY_FILES = new Set([
  "deploy/configure-blog-ssh.sh",
  "deploy/retry-ssh.sh",
  "deploy/blog-host-key.pub",
]);

const BLOG_DEPLOY_SCRIPTS = new Set([
  "deploy/assemble-static-release.sh",
  "deploy/verify-docs-content.mjs",
  "deploy/test-configure-blog-ssh.sh",
  "deploy/test-retry-ssh.sh",
]);

const SHARED_WORKSPACE_CONFIG_FILES = new Set([
  "pnpm-workspace.yaml",
  ".npmrc",
]);

function createEmptyFlags() {
  return {
    blog: false,
    blogWeb: false,
    blogDeploy: false,
    contract: false,
    api: false,
    imageBed: false,
    uploadCli: false,
  };
}

function createAllTrueFlags() {
  return {
    blog: true,
    blogWeb: true,
    blogDeploy: true,
    contract: true,
    api: true,
    imageBed: true,
    uploadCli: true,
  };
}

function mergeFlags(target, source) {
  for (const key of Object.keys(target)) {
    if (source[key]) target[key] = true;
  }
}

function unquoteYamlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function parseYamlKeyValue(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;

  if (trimmed.startsWith("'")) {
    let idx = 1;
    while (idx < trimmed.length) {
      if (trimmed[idx] === "'") {
        if (trimmed[idx + 1] === "'") {
          idx += 2;
          continue;
        }
        break;
      }
      idx += 1;
    }
    if (idx >= trimmed.length || trimmed[idx] !== "'") return null;
    const afterQuote = trimmed.slice(idx + 1);
    if (!afterQuote.startsWith(":")) return null;
    const key = trimmed.slice(1, idx).replaceAll("''", "'");
    const value = afterQuote.slice(1).trim();
    return { key, value };
  }

  if (trimmed.startsWith('"')) {
    let idx = 1;
    while (idx < trimmed.length) {
      if (trimmed[idx] === "\\") {
        idx += 2;
        continue;
      }
      if (trimmed[idx] === '"') break;
      idx += 1;
    }
    if (idx >= trimmed.length || trimmed[idx] !== '"') return null;
    const afterQuote = trimmed.slice(idx + 1);
    if (!afterQuote.startsWith(":")) return null;
    const key = unquoteYamlScalar(trimmed.slice(0, idx + 1));
    const value = afterQuote.slice(1).trim();
    return { key, value };
  }

  const match = /^([^:]+):(?:\s+(.*))?$/.exec(trimmed);
  if (!match) return null;
  return {
    key: match[1].trim(),
    value: (match[2] ?? "").trim(),
  };
}

function countIndent(line) {
  let indent = 0;
  while (indent < line.length && line[indent] === " ") indent += 1;
  return indent;
}

const ALLOWED_TOP_SECTIONS = new Set([
  "settings",
  "overrides",
  "patchedDependencies",
  "importers",
  "packages",
  "snapshots",
]);

/**
 * Parse a pnpm v9 lockfile into structured sections suitable for exact
 * importer transitive dependency closure comparison.
 * Returns null if the lockfile is malformed, contains unrecognized top-level
 * sections or unsupported nested patchedDependencies, or uses an unsupported
 * major version (triggers fail-safe full rebuild/deploy).
 */
export function parsePnpmLockfile(content) {
  if (typeof content !== "string" || !content.trim()) return null;

  const lines = content.split(/\r?\n/);
  let lockfileVersion = null;
  const settingsLines = [];
  const overridesLines = [];
  const patchedDependencies = new Map();
  const importers = new Map();
  const packages = new Map();
  const snapshots = new Map();

  let topSection = null;
  let currentImporter = null;
  let currentImporterGroup = null;
  let currentImporterDep = null;
  let currentPackageKey = null;
  let currentPackageLines = null;
  let currentSnapshotKey = null;
  let currentSnapshotLines = null;
  let currentSnapshotSubSection = null;

  const flushPackage = () => {
    if (currentPackageKey !== null) {
      packages.set(currentPackageKey, currentPackageLines.join("\n"));
      currentPackageKey = null;
      currentPackageLines = null;
    }
  };

  const flushSnapshot = () => {
    if (currentSnapshotKey !== null) {
      const entry = snapshots.get(currentSnapshotKey);
      entry.raw = currentSnapshotLines.join("\n");
      currentSnapshotKey = null;
      currentSnapshotLines = null;
      currentSnapshotSubSection = null;
    }
  };

  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;

    const indent = countIndent(line);
    if (indent === 0) {
      flushPackage();
      flushSnapshot();
      currentImporter = null;
      currentImporterGroup = null;
      currentImporterDep = null;

      const kv = parseYamlKeyValue(line);
      if (!kv) return null;

      if (kv.key === "lockfileVersion") {
        if (!kv.value) return null;
        lockfileVersion = unquoteYamlScalar(kv.value);
        topSection = null;
      } else if (ALLOWED_TOP_SECTIONS.has(kv.key)) {
        if (kv.value && kv.value !== "{}") {
          return null;
        }
        topSection = kv.value === "{}" ? null : kv.key;
      } else {
        // Unknown top-level section (e.g. catalogs, pnpmfileChecksum,
        // packageExtensionsChecksum) -> fail safe.
        return null;
      }
      continue;
    }

    if (topSection === null) {
      return null;
    }

    if (topSection === "settings") {
      settingsLines.push(line.trimEnd());
      continue;
    }

    if (topSection === "overrides") {
      overridesLines.push(line.trimEnd());
      continue;
    }

    if (topSection === "patchedDependencies") {
      if (indent !== 2) return null;
      const kv = parseYamlKeyValue(line);
      if (!kv || !kv.value || kv.value === "{}") return null;
      patchedDependencies.set(kv.key, unquoteYamlScalar(kv.value));
      continue;
    }

    if (topSection === "importers") {
      if (indent === 2) {
        const kv = parseYamlKeyValue(line);
        if (!kv) return null;
        currentImporter = {
          rawLines: [line.trimEnd()],
          deps: [],
        };
        importers.set(kv.key, currentImporter);
        currentImporterGroup = null;
        currentImporterDep = null;
      } else if (currentImporter) {
        currentImporter.rawLines.push(line.trimEnd());
        if (indent === 4) {
          const kv = parseYamlKeyValue(line);
          currentImporterGroup = kv ? kv.key : null;
          currentImporterDep = null;
        } else if (
          indent === 6 &&
          (currentImporterGroup === "dependencies" ||
            currentImporterGroup === "devDependencies" ||
            currentImporterGroup === "optionalDependencies" ||
            currentImporterGroup === "peerDependencies")
        ) {
          const kv = parseYamlKeyValue(line);
          if (kv) {
            currentImporterDep = {
              group: currentImporterGroup,
              name: kv.key,
              specifier: "",
              version: "",
            };
            currentImporter.deps.push(currentImporterDep);
          }
        } else if (indent === 8 && currentImporterDep) {
          const kv = parseYamlKeyValue(line);
          if (kv?.key === "specifier") {
            currentImporterDep.specifier = unquoteYamlScalar(kv.value);
          } else if (kv?.key === "version") {
            currentImporterDep.version = unquoteYamlScalar(kv.value);
          }
        }
      } else {
        return null;
      }
      continue;
    }

    if (topSection === "packages") {
      if (indent === 2) {
        flushPackage();
        const kv = parseYamlKeyValue(line);
        if (!kv) return null;
        currentPackageKey = kv.key;
        currentPackageLines = [line.trimEnd()];
      } else if (currentPackageLines) {
        currentPackageLines.push(line.trimEnd());
      } else {
        return null;
      }
      continue;
    }

    if (topSection === "snapshots") {
      if (indent === 2) {
        flushSnapshot();
        const kv = parseYamlKeyValue(line);
        if (!kv) return null;
        currentSnapshotKey = kv.key;
        currentSnapshotLines = [line.trimEnd()];
        currentSnapshotSubSection = null;
        snapshots.set(currentSnapshotKey, { raw: "", deps: [] });
      } else if (currentSnapshotLines) {
        currentSnapshotLines.push(line.trimEnd());
        if (indent === 4) {
          const kv = parseYamlKeyValue(line);
          currentSnapshotSubSection = kv ? kv.key : null;
        } else if (
          indent === 6 &&
          (currentSnapshotSubSection === "dependencies" ||
            currentSnapshotSubSection === "optionalDependencies")
        ) {
          const kv = parseYamlKeyValue(line);
          if (kv && kv.value) {
            snapshots.get(currentSnapshotKey).deps.push({
              name: kv.key,
              version: unquoteYamlScalar(kv.value),
            });
          }
        }
      } else {
        return null;
      }
    }
  }

  flushPackage();
  flushSnapshot();

  if (!lockfileVersion || !/^9(?:\.|$)/.test(lockfileVersion)) {
    return null;
  }
  if (importers.size === 0 || packages.size === 0 || snapshots.size === 0) {
    return null;
  }

  const normalizedImporters = new Map();
  for (const [key, entry] of importers.entries()) {
    normalizedImporters.set(key, {
      raw: entry.rawLines.join("\n"),
      deps: entry.deps,
    });
  }

  return {
    lockfileVersion,
    settings: settingsLines.join("\n"),
    overrides: overridesLines.join("\n"),
    patchedDependencies,
    importers: normalizedImporters,
    packages,
    snapshots,
  };
}

function resolveSnapshotKey(lockfile, depName, versionRef) {
  if (lockfile.snapshots.has(versionRef)) {
    return versionRef;
  }
  const combined = `${depName}@${versionRef}`;
  if (lockfile.snapshots.has(combined)) {
    return combined;
  }
  return null;
}

function snapshotKeyToPackageKey(snapshotKey) {
  const parenIndex = snapshotKey.indexOf("(");
  return parenIndex >= 0 ? snapshotKey.slice(0, parenIndex) : snapshotKey;
}

function packageKeyToBareName(packageKey) {
  const atIndex = packageKey.lastIndexOf("@");
  return atIndex > 0 ? packageKey.slice(0, atIndex) : packageKey;
}

function resolveWorkspaceLink(fromImporter, linkSpec) {
  const relative = linkSpec.slice("link:".length);
  const base = fromImporter === "." ? "" : fromImporter;
  const joined = path.posix.normalize(path.posix.join(base, relative));
  return joined === "" || joined === "." ? "." : joined.replace(/\/$/, "");
}

/**
 * Extract the exact transitive dependency closure fingerprint for a set of
 * workspace importers. Fails safe (`ok: false`) if any referenced dependency
 * cannot be resolved in the lockfile.
 */
export function extractImporterClosure(lockfile, importerPaths) {
  if (!lockfile) {
    return { ok: false, reason: "invalid-lockfile" };
  }

  const visitedImporters = new Set();
  const importerQueue = [...importerPaths];
  const visitedSnapshots = new Set();
  const snapshotQueue = [];
  const visitedPackages = new Set();

  while (importerQueue.length > 0) {
    const importerPath = importerQueue.shift();
    if (visitedImporters.has(importerPath)) continue;
    visitedImporters.add(importerPath);

    const importer = lockfile.importers.get(importerPath);
    if (!importer) continue;

    for (const dep of importer.deps) {
      if (!dep.version) {
        return {
          ok: false,
          reason: `missing-version:${importerPath}:${dep.name}`,
        };
      }
      if (dep.version.startsWith("link:")) {
        const linkedImporter = resolveWorkspaceLink(importerPath, dep.version);
        if (!visitedImporters.has(linkedImporter)) {
          importerQueue.push(linkedImporter);
        }
      } else {
        snapshotQueue.push({ name: dep.name, version: dep.version });
      }
    }
  }

  while (snapshotQueue.length > 0) {
    const { name, version } = snapshotQueue.shift();
    if (version.startsWith("link:")) continue;

    const snapshotKey = resolveSnapshotKey(lockfile, name, version);
    if (!snapshotKey) {
      return {
        ok: false,
        reason: `unresolved-snapshot:${name}@${version}`,
      };
    }

    if (visitedSnapshots.has(snapshotKey)) continue;
    visitedSnapshots.add(snapshotKey);

    const packageKey = snapshotKeyToPackageKey(snapshotKey);
    if (!lockfile.packages.has(packageKey)) {
      return {
        ok: false,
        reason: `unresolved-package:${packageKey}`,
      };
    }
    visitedPackages.add(packageKey);

    const snapshotEntry = lockfile.snapshots.get(snapshotKey);
    for (const childDep of snapshotEntry.deps) {
      snapshotQueue.push(childDep);
    }
  }

  const hash = createHash("sha256");
  hash.update(`lockfileVersion:${lockfile.lockfileVersion}\n`);
  hash.update(`settings:\n${lockfile.settings}\n`);
  hash.update(`overrides:\n${lockfile.overrides || ""}\n`);

  for (const importerPath of [...visitedImporters].sort()) {
    const entry = lockfile.importers.get(importerPath);
    hash.update(`importer:${importerPath}\n${entry ? entry.raw : "<MISSING>"}\n`);
  }

  for (const snapshotKey of [...visitedSnapshots].sort()) {
    hash.update(`snapshot:${snapshotKey}\n${lockfile.snapshots.get(snapshotKey).raw}\n`);
  }

  for (const packageKey of [...visitedPackages].sort()) {
    hash.update(`package:${packageKey}\n${lockfile.packages.get(packageKey)}\n`);
    if (lockfile.patchedDependencies.has(packageKey)) {
      hash.update(
        `patch:${packageKey}=${lockfile.patchedDependencies.get(packageKey)}\n`,
      );
    }
    const bareName = packageKeyToBareName(packageKey);
    if (bareName !== packageKey && lockfile.patchedDependencies.has(bareName)) {
      hash.update(
        `patch-bare:${bareName}=${lockfile.patchedDependencies.get(bareName)}\n`,
      );
    }
  }

  return {
    ok: true,
    hash: hash.digest("hex"),
    importerCount: visitedImporters.size,
    snapshotCount: visitedSnapshots.size,
    packageCount: visitedPackages.size,
  };
}

export function hasLockfileClosureChanged(beforeLockfile, afterLockfile, importerPaths) {
  if (!beforeLockfile || !afterLockfile) {
    return { changed: true, reason: "lockfile-parse-fallback" };
  }

  const beforeClosure = extractImporterClosure(beforeLockfile, importerPaths);
  if (!beforeClosure.ok) {
    return { changed: true, reason: `before:${beforeClosure.reason}` };
  }

  const afterClosure = extractImporterClosure(afterLockfile, importerPaths);
  if (!afterClosure.ok) {
    return { changed: true, reason: `after:${afterClosure.reason}` };
  }

  if (beforeClosure.hash !== afterClosure.hash) {
    return { changed: true, reason: "closure-diff" };
  }

  return { changed: false, reason: "closure-identical" };
}

function classifyRootScriptName(scriptName) {
  const flags = createEmptyFlags();

  if (scriptName.startsWith("image-bed:")) {
    flags.imageBed = true;
    return { known: true, flags };
  }
  if (scriptName.startsWith("shared:")) {
    flags.imageBed = true;
    flags.uploadCli = true;
    return { known: true, flags };
  }
  if (scriptName.startsWith("upload-cli:")) {
    flags.uploadCli = true;
    return { known: true, flags };
  }
  if (scriptName.startsWith("api:") || scriptName.startsWith("contract:")) {
    flags.contract = true;
    flags.api = true;
    return { known: true, flags };
  }
  if (scriptName.startsWith("blog-web:")) {
    flags.blog = true;
    flags.blogWeb = true;
    return { known: true, flags };
  }
  if (scriptName.startsWith("content-tools:")) {
    flags.blog = true;
    flags.blogWeb = true;
    flags.blogDeploy = true;
    flags.contract = true;
    return { known: true, flags };
  }
  if (
    scriptName === "dev" ||
    scriptName === "dev:blog" ||
    scriptName === "typecheck" ||
    scriptName === "build" ||
    scriptName === "verify:dist" ||
    scriptName === "preview" ||
    scriptName === "analyze" ||
    scriptName === "test" ||
    scriptName.startsWith("test:") ||
    scriptName.startsWith("build:") ||
    scriptName.startsWith("generate:") ||
    scriptName.startsWith("optimize:") ||
    scriptName.startsWith("content:") ||
    scriptName.startsWith("deploy:")
  ) {
    flags.blog = true;
    flags.blogWeb = true;
    flags.blogDeploy = true;
    return { known: true, flags };
  }

  return { known: false, flags: createAllTrueFlags() };
}

export function classifyRootPackageJsonDiff(beforeContent, afterContent) {
  if (typeof beforeContent !== "string" || typeof afterContent !== "string") {
    return { flags: createAllTrueFlags(), reason: "root-package-missing-side" };
  }

  let beforeJson;
  let afterJson;
  try {
    beforeJson = JSON.parse(beforeContent);
    afterJson = JSON.parse(afterContent);
  } catch {
    return { flags: createAllTrueFlags(), reason: "root-package-parse-error" };
  }

  const allTopKeys = new Set([
    ...Object.keys(beforeJson ?? {}),
    ...Object.keys(afterJson ?? {}),
  ]);

  for (const key of allTopKeys) {
    if (key === "scripts") continue;
    if (JSON.stringify(beforeJson?.[key]) !== JSON.stringify(afterJson?.[key])) {
      return {
        flags: createAllTrueFlags(),
        reason: `root-package-shared-field:${key}`,
      };
    }
  }

  const beforeScripts = beforeJson?.scripts ?? {};
  const afterScripts = afterJson?.scripts ?? {};
  const scriptKeys = new Set([
    ...Object.keys(beforeScripts),
    ...Object.keys(afterScripts),
  ]);

  const flags = createEmptyFlags();
  const changedScripts = [];

  for (const name of scriptKeys) {
    if (beforeScripts[name] === afterScripts[name]) continue;
    changedScripts.push(name);
    const classified = classifyRootScriptName(name);
    mergeFlags(flags, classified.flags);
    if (!classified.known) {
      return {
        flags: createAllTrueFlags(),
        reason: `root-package-unknown-script:${name}`,
      };
    }
  }

  return {
    flags,
    reason:
      changedScripts.length > 0
        ? `root-package-scripts:${changedScripts.join(",")}`
        : "root-package-no-semantic-diff",
  };
}

function normalizeRepoPath(filePath) {
  return filePath.replaceAll("\\", "/").replace(/^\.\//, "");
}

/**
 * Evaluate which monorepo domains must run CI / deploy given the changed files
 * and lazy readers for base/head file contents.
 */
export function evaluateChangedFiles({
  changedFiles,
  readFileAtBase,
  readFileAtHead,
  eventName = "push",
}) {
  const reasons = [];

  if (eventName === "workflow_dispatch") {
    return {
      flags: createAllTrueFlags(),
      reasons: ["event:workflow_dispatch"],
    };
  }

  if (!Array.isArray(changedFiles)) {
    return {
      flags: createAllTrueFlags(),
      reasons: ["fallback:missing-diff"],
    };
  }

  const flags = createEmptyFlags();
  let sawLockfile = false;
  let sawRootPackageJson = false;

  for (const rawFile of changedFiles) {
    const file = normalizeRepoPath(rawFile);
    if (!file) continue;

    if (file === "pnpm-lock.yaml") {
      sawLockfile = true;
      continue;
    }

    if (file === "package.json") {
      sawRootPackageJson = true;
      continue;
    }

    if (file.startsWith("scripts/ci/")) {
      mergeFlags(flags, createAllTrueFlags());
      reasons.push(`shared-ci-script:${file}`);
      continue;
    }

    if (SHARED_WORKSPACE_CONFIG_FILES.has(file) || file.startsWith("patches/")) {
      flags.blog = true;
      flags.blogWeb = true;
      flags.blogDeploy = true;
      flags.contract = true;
      flags.imageBed = true;
      flags.uploadCli = true;
      reasons.push(`shared-workspace-config:${file}`);
      continue;
    }

    if (SHARED_SSH_DEPLOY_FILES.has(file)) {
      flags.blog = true;
      flags.blogDeploy = true;
      flags.imageBed = true;
      reasons.push(`shared-ssh-deploy:${file}`);
      continue;
    }

    if (file === ".github/workflows/ci.yml") {
      flags.blog = true;
      flags.blogWeb = true;
      flags.blogDeploy = true;
      flags.contract = true;
      flags.api = true;
      reasons.push(`workflow:${file}`);
      continue;
    }

    if (file === ".github/workflows/deploy-image-bed.yml") {
      flags.imageBed = true;
      flags.uploadCli = true;
      reasons.push(`workflow:${file}`);
      continue;
    }

    if (file.startsWith("apps/blog/")) {
      flags.blog = true;
      flags.blogWeb = true;
      flags.blogDeploy = true;
      reasons.push(`blog:${file}`);
      continue;
    }

    if (file.startsWith("apps/blog-web/")) {
      flags.blog = true;
      flags.blogWeb = true;
      reasons.push(`blog-web:${file}`);
      continue;
    }

    if (file.startsWith("packages/content-tools/")) {
      flags.blog = true;
      flags.blogWeb = true;
      flags.blogDeploy = true;
      flags.contract = true;
      reasons.push(`content-tools:${file}`);
      continue;
    }

    if (
      file.startsWith("server/") ||
      file.startsWith("tests/server/") ||
      file === "deploy/export-go-metrics.py"
    ) {
      flags.blog = true;
      reasons.push(`blog-server:${file}`);
      continue;
    }

    if (BLOG_DEPLOY_SCRIPTS.has(file)) {
      flags.blog = true;
      flags.blogDeploy = true;
      reasons.push(`blog-deploy-script:${file}`);
      continue;
    }

    if (
      file.startsWith("services/api/") ||
      file.startsWith("packages/api-contract/") ||
      file === "go.work"
    ) {
      flags.contract = true;
      flags.api = true;
      reasons.push(`go-api:${file}`);
      continue;
    }

    if (file.startsWith("apps/image-bed-api/") || file.startsWith("apps/image-bed-web/")) {
      flags.imageBed = true;
      reasons.push(`image-bed:${file}`);
      continue;
    }

    if (file.startsWith("packages/shared/")) {
      flags.imageBed = true;
      flags.uploadCli = true;
      reasons.push(`shared:${file}`);
      continue;
    }

    if (file.startsWith("packages/upload-cli/")) {
      flags.uploadCli = true;
      reasons.push(`upload-cli:${file}`);
      continue;
    }

    if (file === ".dockerignore") {
      flags.imageBed = true;
      reasons.push(`image-bed-docker:${file}`);
      continue;
    }

    if (file.startsWith("deploy/image-bed/") && !file.endsWith(".md")) {
      flags.imageBed = true;
      reasons.push(`image-bed-deploy:${file}`);
    }
  }

  if (sawRootPackageJson) {
    const beforePkg = readFileAtBase ? readFileAtBase("package.json") : null;
    const afterPkg = readFileAtHead ? readFileAtHead("package.json") : null;
    const classified = classifyRootPackageJsonDiff(beforePkg, afterPkg);
    mergeFlags(flags, classified.flags);
    reasons.push(classified.reason);
  }

  if (sawLockfile) {
    const beforeRaw = readFileAtBase ? readFileAtBase("pnpm-lock.yaml") : null;
    const afterRaw = readFileAtHead ? readFileAtHead("pnpm-lock.yaml") : null;
    const beforeLock = parsePnpmLockfile(beforeRaw);
    const afterLock = parsePnpmLockfile(afterRaw);

    if (!flags.blogDeploy) {
      const res = hasLockfileClosureChanged(
        beforeLock,
        afterLock,
        TARGET_IMPORTERS.blogDeploy,
      );
      if (res.changed) {
        flags.blog = true;
        flags.blogDeploy = true;
        reasons.push(`lockfile:blogDeploy:${res.reason}`);
      }
    }

    if (!flags.blogWeb) {
      const res = hasLockfileClosureChanged(
        beforeLock,
        afterLock,
        TARGET_IMPORTERS.blogWeb,
      );
      if (res.changed) {
        flags.blog = true;
        flags.blogWeb = true;
        reasons.push(`lockfile:blogWeb:${res.reason}`);
      }
    }

    if (!flags.contract) {
      const res = hasLockfileClosureChanged(
        beforeLock,
        afterLock,
        TARGET_IMPORTERS.contract,
      );
      if (res.changed) {
        flags.contract = true;
        reasons.push(`lockfile:contract:${res.reason}`);
      }
    }

    if (!flags.imageBed) {
      const res = hasLockfileClosureChanged(
        beforeLock,
        afterLock,
        TARGET_IMPORTERS.imageBed,
      );
      if (res.changed) {
        flags.imageBed = true;
        reasons.push(`lockfile:imageBed:${res.reason}`);
      }
    }

    if (!flags.uploadCli) {
      const res = hasLockfileClosureChanged(
        beforeLock,
        afterLock,
        TARGET_IMPORTERS.uploadCli,
      );
      if (res.changed) {
        flags.uploadCli = true;
        reasons.push(`lockfile:uploadCli:${res.reason}`);
      }
    }
  }

  return { flags, reasons };
}

function runGit(args, { cwd = process.cwd(), allowFailure = false } = {}) {
  try {
    return execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (allowFailure) return null;
    throw error;
  }
}

function commitExists(ref, cwd) {
  if (!ref || ref === ZERO_SHA) return false;
  return runGit(["cat-file", "-e", `${ref}^{commit}`], { cwd, allowFailure: true }) !== null;
}

function resolveGitComparisonRefs({ eventName, baseSha, headSha, cwd }) {
  const effectiveHead = headSha && headSha !== ZERO_SHA ? headSha : "HEAD";

  if (eventName === "pull_request") {
    // GitHub Actions checks out the synthetic PR merge commit (parents: [base, head]).
    if (commitExists(`${effectiveHead}^2`, cwd) && commitExists(`${effectiveHead}^1`, cwd)) {
      return { baseRef: `${effectiveHead}^1`, headRef: effectiveHead };
    }
  }

  if (!baseSha || baseSha === ZERO_SHA) {
    return null;
  }

  if (!commitExists(baseSha, cwd)) {
    runGit(["fetch", "--no-tags", "--depth=1", "origin", baseSha], {
      cwd,
      allowFailure: true,
    });
  }

  if (!commitExists(baseSha, cwd) || !commitExists(effectiveHead, cwd)) {
    return null;
  }

  return { baseRef: baseSha, headRef: effectiveHead };
}

export function detectGitChanges({
  eventName = process.env.GITHUB_EVENT_NAME || "push",
  baseSha = "",
  headSha = process.env.GITHUB_SHA || "HEAD",
  cwd = process.cwd(),
} = {}) {
  if (eventName === "workflow_dispatch") {
    return evaluateChangedFiles({
      changedFiles: [],
      eventName,
    });
  }

  const refs = resolveGitComparisonRefs({ eventName, baseSha, headSha, cwd });
  if (!refs) {
    return evaluateChangedFiles({
      changedFiles: null,
      eventName,
    });
  }

  const diffOut = runGit(
    [
      "-c",
      "core.quotepath=false",
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      refs.baseRef,
      refs.headRef,
    ],
    { cwd, allowFailure: true },
  );
  if (diffOut === null) {
    return evaluateChangedFiles({
      changedFiles: null,
      eventName,
    });
  }

  const changedFiles = diffOut.split("\0").filter(Boolean);

  const readAtRef = (ref) => (repoFile) =>
    runGit(["show", `${ref}:${repoFile}`], { cwd, allowFailure: true });

  return evaluateChangedFiles({
    changedFiles,
    readFileAtBase: readAtRef(refs.baseRef),
    readFileAtHead: readAtRef(refs.headRef),
    eventName,
  });
}

function parseCliArgs(argv) {
  const args = {
    eventName: process.env.GITHUB_EVENT_NAME || "push",
    base: "",
    head: process.env.GITHUB_SHA || "HEAD",
    githubOutput: process.env.GITHUB_OUTPUT || "",
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--event" && argv[i + 1]) {
      args.eventName = argv[++i];
    } else if (token === "--base" && argv[i + 1]) {
      args.base = argv[++i];
    } else if (token === "--head" && argv[i + 1]) {
      args.head = argv[++i];
    } else if (token === "--github-output" && argv[i + 1]) {
      args.githubOutput = argv[++i];
    }
  }
  return args;
}

function formatOutputs(flags) {
  return {
    blog: String(flags.blog),
    blog_web: String(flags.blogWeb),
    blog_deploy: String(flags.blogDeploy),
    contract: String(flags.contract),
    api: String(flags.api),
    image_bed: String(flags.imageBed),
    upload_cli: String(flags.uploadCli),
    should_run_image_bed: String(flags.imageBed || flags.uploadCli),
    should_deploy_image_bed: String(flags.imageBed),
  };
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const result = detectGitChanges({
    eventName: args.eventName,
    baseSha: args.base,
    headSha: args.head,
  });
  const outputs = formatOutputs(result.flags);

  if (args.githubOutput) {
    const lines = Object.entries(outputs)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n");
    appendFileSync(args.githubOutput, `${lines}\n`, "utf8");
  }

  console.log(
    JSON.stringify(
      {
        eventName: args.eventName,
        base: args.base || "(auto)",
        head: args.head,
        outputs,
        reasons: result.reasons.slice(0, 30),
        totalReasons: result.reasons.length,
      },
      null,
      2,
    ),
  );
}

const isMainModule =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMainModule) {
  main();
}
