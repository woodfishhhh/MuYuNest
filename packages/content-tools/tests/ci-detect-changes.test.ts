import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  ZERO_SHA,
  classifyRootPackageJsonDiff,
  detectGitChanges,
  evaluateChangedFiles,
  extractImporterClosure,
  hasLockfileClosureChanged,
  parsePnpmLockfile,
  TARGET_IMPORTERS,
} from "../../../scripts/ci/detect-changes.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);
const currentLockfileRaw = readFileSync(path.join(repoRoot, "pnpm-lock.yaml"), "utf8");
const currentPackageJsonRaw = readFileSync(path.join(repoRoot, "package.json"), "utf8");

describe("scripts/ci/detect-changes.mjs", () => {
  describe("real repository lockfile parsing and closures", () => {
    it("parses the live pnpm-lock.yaml v9 and resolves all target closures cleanly", () => {
      const parsed = parsePnpmLockfile(currentLockfileRaw);
      expect(parsed).not.toBeNull();
      expect(parsed?.lockfileVersion).toMatch(/^9\./);

      for (const [name, importers] of Object.entries(TARGET_IMPORTERS)) {
        const closure = extractImporterClosure(parsed, importers);
        expect(closure.ok, `expected ${name} closure to resolve`).toBe(true);
        expect(closure.packageCount).toBeGreaterThan(0);
        expect(closure.snapshotCount).toBeGreaterThan(0);
      }
    });

    it("detects zero image-bed impact for real history 29eedcb..9115f80 (blog + fast-check lockfile edit)", () => {
      const result = detectGitChanges({
        eventName: "push",
        baseSha: "29eedcb",
        headSha: "9115f80",
        cwd: repoRoot,
      });

      expect(result.flags.blog).toBe(true);
      expect(result.flags.blogWeb).toBe(true);
      expect(result.flags.blogDeploy).toBe(true);
      expect(result.flags.imageBed).toBe(false);
      expect(result.flags.uploadCli).toBe(false);
    });

    it("detects only image-bed impact for real history b710b6f~1..b710b6f", () => {
      const result = detectGitChanges({
        eventName: "push",
        baseSha: "b710b6f~1",
        headSha: "b710b6f",
        cwd: repoRoot,
      });

      expect(result.flags.imageBed).toBe(true);
      expect(result.flags.blog).toBe(false);
      expect(result.flags.blogWeb).toBe(false);
      expect(result.flags.blogDeploy).toBe(false);
      expect(result.flags.contract).toBe(false);
      expect(result.flags.api).toBe(false);
    });

    it("skips Go API, contract, and image-bed for pure blog scene commit 9081b55~1..9081b55", () => {
      const result = detectGitChanges({
        eventName: "push",
        baseSha: "9081b55~1",
        headSha: "9081b55",
        cwd: repoRoot,
      });

      expect(result.flags.blog).toBe(true);
      expect(result.flags.blogWeb).toBe(true);
      expect(result.flags.blogDeploy).toBe(true);
      expect(result.flags.contract).toBe(false);
      expect(result.flags.api).toBe(false);
      expect(result.flags.imageBed).toBe(false);
    });

    it("skips blog deploy and image-bed for pure Go API commit 68d5c33~1..68d5c33", () => {
      const result = detectGitChanges({
        eventName: "push",
        baseSha: "68d5c33~1",
        headSha: "68d5c33",
        cwd: repoRoot,
      });

      expect(result.flags.contract).toBe(true);
      expect(result.flags.api).toBe(true);
      expect(result.flags.blog).toBe(false);
      expect(result.flags.blogDeploy).toBe(false);
      expect(result.flags.imageBed).toBe(false);
    });
  });

  describe("synthetic lockfile transitive dependency isolation", () => {
    it("triggers image-bed (and not blog) when an image-bed transitive dependency changes", () => {
      // `pino` is only in apps/image-bed-api; mutating one of its transitive packages'
      // integrity hashes must trigger imageBed while leaving blog untouched.
      const beforeLock = parsePnpmLockfile(currentLockfileRaw);
      expect(beforeLock).not.toBeNull();

      // Pick a transitive package exclusively in pino's tree (e.g., thread-stream or atomic-sleep).
      const targetPkg = [...beforeLock!.packages.keys()].find((k) =>
        k.startsWith("atomic-sleep@"),
      );
      expect(targetPkg).toBeDefined();

      const originalBlock = beforeLock!.packages.get(targetPkg!)!;
      const mutatedBlock = originalBlock.replace(
        /integrity: sha512-[A-Za-z0-9+/=]+/,
        "integrity: sha512-MUTATEDTRANSITIVEINTEGRITYHASH==",
      );
      expect(mutatedBlock).not.toBe(originalBlock);
      const mutatedRaw = currentLockfileRaw.replace(originalBlock, mutatedBlock);

      const res = evaluateChangedFiles({
        changedFiles: ["pnpm-lock.yaml"],
        readFileAtBase: () => currentLockfileRaw,
        readFileAtHead: () => mutatedRaw,
        eventName: "push",
      });

      expect(res.flags.imageBed).toBe(true);
      expect(res.flags.blog).toBe(false);
      expect(res.flags.blogWeb).toBe(false);
      expect(res.flags.blogDeploy).toBe(false);
      expect(res.flags.contract).toBe(false);
      expect(res.flags.api).toBe(false);
    });

    it("triggers both blog and image-bed when a shared dependency changes in pnpm-lock.yaml", () => {
      const beforeLock = parsePnpmLockfile(currentLockfileRaw);
      const sharpPkg = [...beforeLock!.packages.keys()].find((k) => k.startsWith("sharp@"));
      expect(sharpPkg).toBeDefined();

      const originalBlock = beforeLock!.packages.get(sharpPkg!)!;
      const mutatedBlock = originalBlock.replace(
        /integrity: sha512-[A-Za-z0-9+/=]+/,
        "integrity: sha512-MUTATEDSHAREDSHARPHASH==",
      );
      expect(mutatedBlock).not.toBe(originalBlock);
      const mutatedRaw = currentLockfileRaw.replace(originalBlock, mutatedBlock);

      const res = evaluateChangedFiles({
        changedFiles: ["pnpm-lock.yaml"],
        readFileAtBase: () => currentLockfileRaw,
        readFileAtHead: () => mutatedRaw,
        eventName: "push",
      });

      expect(res.flags.blog).toBe(true);
      expect(res.flags.blogWeb).toBe(true);
      expect(res.flags.blogDeploy).toBe(true);
      expect(res.flags.imageBed).toBe(true);
    });

    it("triggers image-bed when a patch is added to an image-bed package in pnpm-lock.yaml", () => {
      const mutatedRaw = currentLockfileRaw.replace(
        "patchedDependencies:\n",
        "patchedDependencies:\n  hono@4.12.19: deadbeefdeadbeef\n",
      );
      expect(mutatedRaw).not.toBe(currentLockfileRaw);

      const res = evaluateChangedFiles({
        changedFiles: ["pnpm-lock.yaml"],
        readFileAtBase: () => currentLockfileRaw,
        readFileAtHead: () => mutatedRaw,
        eventName: "push",
      });

      expect(res.flags.imageBed).toBe(true);
      expect(res.flags.blog).toBe(false);
      expect(res.flags.blogDeploy).toBe(false);
    });

    it("fails safe (changed=true) when lockfile is malformed or uses an unsupported version", () => {
      const unsupported = currentLockfileRaw.replace("lockfileVersion: '9.0'", "lockfileVersion: '10.0'");
      expect(parsePnpmLockfile(unsupported)).toBeNull();

      const res = hasLockfileClosureChanged(
        parsePnpmLockfile(currentLockfileRaw),
        parsePnpmLockfile(unsupported),
        TARGET_IMPORTERS.imageBed,
      );
      expect(res.changed).toBe(true);
    });

    it("fails safe on unrecognized top-level YAML sections (catalogs, pnpmfileChecksum, packageExtensionsChecksum)", () => {
      const extraSections = [
        "\ncatalogs:\n  default:\n    vue: 3.5.34\n",
        "\npnpmfileChecksum: sha256-deadbeef\n",
        "\npackageExtensionsChecksum: sha256-cafebabe\n",
      ];

      for (const snippet of extraSections) {
        const mutated = `${currentLockfileRaw}${snippet}`;
        expect(parsePnpmLockfile(mutated)).toBeNull();

        const res = evaluateChangedFiles({
          changedFiles: ["pnpm-lock.yaml"],
          readFileAtBase: () => currentLockfileRaw,
          readFileAtHead: () => mutated,
          eventName: "push",
        });

        expect(res.flags.blog).toBe(true);
        expect(res.flags.blogWeb).toBe(true);
        expect(res.flags.blogDeploy).toBe(true);
        expect(res.flags.contract).toBe(true);
        expect(res.flags.imageBed).toBe(true);
        expect(res.flags.uploadCli).toBe(true);
      }
    });

    it("fails safe on unexpected scalar value on a top-level mapping section header", () => {
      const mutated = currentLockfileRaw.replace("settings:\n", "settings: unexpected-scalar\n");
      expect(parsePnpmLockfile(mutated)).toBeNull();

      const res = evaluateChangedFiles({
        changedFiles: ["pnpm-lock.yaml"],
        readFileAtBase: () => currentLockfileRaw,
        readFileAtHead: () => mutated,
        eventName: "push",
      });

      expect(res.flags.blogDeploy).toBe(true);
      expect(res.flags.imageBed).toBe(true);
      expect(res.flags.contract).toBe(true);
    });

    it("fails safe on multi-line nested patchedDependencies entries (4-space hash/path)", () => {
      const mutated = currentLockfileRaw.replace(
        "patchedDependencies:\n",
        "patchedDependencies:\n  hono@4.12.19:\n    hash: deadbeef\n    path: patches/hono@4.12.19.patch\n",
      );
      expect(mutated).not.toBe(currentLockfileRaw);
      expect(parsePnpmLockfile(mutated)).toBeNull();

      const res = evaluateChangedFiles({
        changedFiles: ["pnpm-lock.yaml"],
        readFileAtBase: () => currentLockfileRaw,
        readFileAtHead: () => mutated,
        eventName: "push",
      });

      expect(res.flags.blog).toBe(true);
      expect(res.flags.blogWeb).toBe(true);
      expect(res.flags.blogDeploy).toBe(true);
      expect(res.flags.contract).toBe(true);
      expect(res.flags.imageBed).toBe(true);
      expect(res.flags.uploadCli).toBe(true);
    });
  });

  describe("non-ASCII / Chinese paths with core.quotepath=true", () => {
    it("detects Chinese and space-containing paths accurately even when git core.quotepath=true", () => {
      const tmpDir = mkdtempSync(path.join(os.tmpdir(), "detect-changes-i18n-"));
      const git = (args: string[]) =>
        execFileSync("git", args, {
          cwd: tmpDir,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });

      try {
        git(["init"]);
        git(["config", "user.name", "CI Test"]);
        git(["config", "user.email", "ci@example.com"]);
        // Match default GitHub Ubuntu runner behavior where non-ASCII paths are octal-escaped.
        git(["config", "core.quotepath", "true"]);

        writeFileSync(path.join(tmpDir, "README.md"), "init\n", "utf8");
        git(["add", "."]);
        git(["commit", "-m", "init"]);
        const baseSha = git(["rev-parse", "HEAD"]).trim();

        const zhPostDir = path.join(tmpDir, "apps/blog/content/source/myblog/数据库");
        const zhAvatarDir = path.join(tmpDir, "apps/blog/public/content/avatars");
        mkdirSync(zhPostDir, { recursive: true });
        mkdirSync(zhAvatarDir, { recursive: true });
        writeFileSync(path.join(zhPostDir, "MySQL 索引优化.md"), "# 索引\n", "utf8");
        writeFileSync(path.join(zhAvatarDir, "有毒的羊.jpg"), "fake-jpg", "utf8");

        git(["add", "."]);
        git(["commit", "-m", "add chinese blog post and avatar"]);
        const blogHeadSha = git(["rev-parse", "HEAD"]).trim();

        // Confirm default git diff --name-only DOES quote/escape these paths under core.quotepath=true.
        const rawQuotedDiff = git(["diff", "--name-only", baseSha, blogHeadSha]);
        expect(rawQuotedDiff).toContain('"apps/blog/');

        const blogRes = detectGitChanges({
          eventName: "push",
          baseSha,
          headSha: blogHeadSha,
          cwd: tmpDir,
        });

        expect(blogRes.flags.blog).toBe(true);
        expect(blogRes.flags.blogWeb).toBe(true);
        expect(blogRes.flags.blogDeploy).toBe(true);
        expect(blogRes.flags.imageBed).toBe(false);
        expect(blogRes.flags.contract).toBe(false);
        expect(blogRes.flags.api).toBe(false);

        const zhImgBedDir = path.join(tmpDir, "apps/image-bed-web/src/静态资源");
        mkdirSync(zhImgBedDir, { recursive: true });
        writeFileSync(path.join(zhImgBedDir, "木鱼 图标.svg"), "<svg/>", "utf8");

        git(["add", "."]);
        git(["commit", "-m", "add chinese image-bed asset"]);
        const imgHeadSha = git(["rev-parse", "HEAD"]).trim();

        const imgRes = detectGitChanges({
          eventName: "push",
          baseSha: blogHeadSha,
          headSha: imgHeadSha,
          cwd: tmpDir,
        });

        expect(imgRes.flags.imageBed).toBe(true);
        expect(imgRes.flags.blog).toBe(false);
        expect(imgRes.flags.blogWeb).toBe(false);
        expect(imgRes.flags.blogDeploy).toBe(false);
      } finally {
        rmSync(tmpDir, { recursive: true, force: true });
      }
    });
  });

  describe("path routing, root package.json classification, and fail-safe boundaries", () => {
    it("isolates image-bed files from blog and vice versa", () => {
      const imageBedOnly = evaluateChangedFiles({
        changedFiles: [
          "apps/image-bed-api/src/server.ts",
          "apps/image-bed-api/Dockerfile",
          "deploy/image-bed/docker-compose.prod.yml",
        ],
      });
      expect(imageBedOnly.flags.imageBed).toBe(true);
      expect(imageBedOnly.flags.blog).toBe(false);
      expect(imageBedOnly.flags.blogDeploy).toBe(false);
      expect(imageBedOnly.flags.contract).toBe(false);
      expect(imageBedOnly.flags.api).toBe(false);

      const blogOnly = evaluateChangedFiles({
        changedFiles: ["apps/blog/src/views/PostView.vue"],
      });
      expect(blogOnly.flags.blog).toBe(true);
      expect(blogOnly.flags.blogWeb).toBe(true);
      expect(blogOnly.flags.blogDeploy).toBe(true);
      expect(blogOnly.flags.imageBed).toBe(false);
      expect(blogOnly.flags.contract).toBe(false);
      expect(blogOnly.flags.api).toBe(false);

      const uploadCliOnly = evaluateChangedFiles({
        changedFiles: ["packages/upload-cli/src/cli.ts"],
      });
      expect(uploadCliOnly.flags.uploadCli).toBe(true);
      expect(uploadCliOnly.flags.imageBed).toBe(false);
      expect(uploadCliOnly.flags.blog).toBe(false);

      const docsOnly = evaluateChangedFiles({
        changedFiles: ["README.md", "docs/muyu-ops-runbook.md", "deploy/image-bed/README.md"],
      });
      expect(Object.values(docsOnly.flags).every((v) => v === false)).toBe(true);
    });

    it("triggers both workflows on truly shared SSH deploy files and workspace configs", () => {
      const sshChange = evaluateChangedFiles({
        changedFiles: ["deploy/configure-blog-ssh.sh"],
      });
      expect(sshChange.flags.blog).toBe(true);
      expect(sshChange.flags.blogDeploy).toBe(true);
      expect(sshChange.flags.imageBed).toBe(true);

      const workspaceChange = evaluateChangedFiles({
        changedFiles: ["pnpm-workspace.yaml"],
      });
      expect(workspaceChange.flags.blog).toBe(true);
      expect(workspaceChange.flags.blogDeploy).toBe(true);
      expect(workspaceChange.flags.imageBed).toBe(true);
      expect(workspaceChange.flags.uploadCli).toBe(true);
    });

    it("isolates workflow self-edits so each workflow only triggers itself", () => {
      const blogWf = evaluateChangedFiles({
        changedFiles: [".github/workflows/ci.yml"],
      });
      expect(blogWf.flags.blog).toBe(true);
      expect(blogWf.flags.blogDeploy).toBe(true);
      expect(blogWf.flags.contract).toBe(true);
      expect(blogWf.flags.api).toBe(true);
      expect(blogWf.flags.imageBed).toBe(false);

      const imgWf = evaluateChangedFiles({
        changedFiles: [".github/workflows/deploy-image-bed.yml"],
      });
      expect(imgWf.flags.imageBed).toBe(true);
      expect(imgWf.flags.uploadCli).toBe(true);
      expect(imgWf.flags.blog).toBe(false);
      expect(imgWf.flags.contract).toBe(false);
      expect(imgWf.flags.api).toBe(false);
    });

    it("classifies root package.json script edits precisely and fails safe on shared fields", () => {
      const parsed = JSON.parse(currentPackageJsonRaw);
      const blogScriptOnly = JSON.stringify({
        ...parsed,
        scripts: { ...parsed.scripts, "build:custom": "pnpm -F @woodfish-nest/blog build" },
      });
      const blogRes = classifyRootPackageJsonDiff(currentPackageJsonRaw, blogScriptOnly);
      expect(blogRes.flags.blog).toBe(true);
      expect(blogRes.flags.blogDeploy).toBe(true);
      expect(blogRes.flags.imageBed).toBe(false);

      const imageBedScriptOnly = JSON.stringify({
        ...parsed,
        scripts: { ...parsed.scripts, "image-bed:custom": "echo ok" },
      });
      const imgRes = classifyRootPackageJsonDiff(currentPackageJsonRaw, imageBedScriptOnly);
      expect(imgRes.flags.imageBed).toBe(true);
      expect(imgRes.flags.blog).toBe(false);

      const pmBump = JSON.stringify({
        ...parsed,
        packageManager: "pnpm@11.12.0",
      });
      const pmRes = classifyRootPackageJsonDiff(currentPackageJsonRaw, pmBump);
      expect(pmRes.flags.blog).toBe(true);
      expect(pmRes.flags.blogDeploy).toBe(true);
      expect(pmRes.flags.imageBed).toBe(true);
      expect(pmRes.flags.api).toBe(true);
    });

    it("fails safe (all true) on workflow_dispatch, ZERO_SHA, or missing/unfetchable base commit", () => {
      const dispatch = detectGitChanges({
        eventName: "workflow_dispatch",
        baseSha: "",
        headSha: "HEAD",
        cwd: repoRoot,
      });
      expect(Object.values(dispatch.flags).every(Boolean)).toBe(true);

      const zeroSha = detectGitChanges({
        eventName: "push",
        baseSha: ZERO_SHA,
        headSha: "HEAD",
        cwd: repoRoot,
      });
      expect(Object.values(zeroSha.flags).every(Boolean)).toBe(true);

      const missingBase = detectGitChanges({
        eventName: "push",
        baseSha: "1111111111111111111111111111111111111111",
        headSha: "HEAD",
        cwd: repoRoot,
      });
      expect(Object.values(missingBase.flags).every(Boolean)).toBe(true);
    });
  });
});
