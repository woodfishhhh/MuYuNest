import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

export type UrlClass = "local-path" | "legacy-woodfish" | "muyu" | "external";
export interface UrlFinding {
  file: string;
  line: number;
  url: string;
  kind: UrlClass;
  host: string | null;
}

const LEGACY_HOSTS = new Set(["woodfishhhh.xyz", "www.woodfishhhh.xyz"]);

export async function collectMarkdownFiles(root: string): Promise<string[]> {
  const results: string[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) results.push(...(await collectMarkdownFiles(full)));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) results.push(full);
  }
  return results;
}

export async function scanImageUrls(contentRoot: string): Promise<UrlFinding[]> {
  const findings: UrlFinding[] = [];
  const patterns = [/!\[[^\]]*]\(([^)]+)\)/g, /<img[^>]+src=["']([^"']+)["'][^>]*>/gi];

  for (const file of await collectMarkdownFiles(contentRoot)) {
    const lines = (await readFile(file, "utf8")).split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const pattern of patterns) {
        pattern.lastIndex = 0;
        for (let m = pattern.exec(line); m; m = pattern.exec(line)) {
          const url = m[1]?.trim();
          if (url) findings.push({ file, line: index + 1, url, ...classifyUrl(url) });
        }
      }
    });
  }
  return findings;
}

export function classifyUrl(input: string): { kind: UrlClass; host: string | null } {
  if (!/^https?:\/\//i.test(input)) return { kind: "local-path", host: null };
  try {
    const host = new URL(input).hostname.toLowerCase();
    if (host === "img.woodfish.site") return { kind: "muyu", host };
    if (LEGACY_HOSTS.has(host)) return { kind: "legacy-woodfish", host };
    return { kind: "external", host };
  } catch {
    return { kind: "external", host: null };
  }
}

export function summarizeFindings(findings: UrlFinding[]) {
  const summary = { total: findings.length, localPath: 0, legacyWoodfish: 0, muyu: 0, external: 0 };
  for (const item of findings) {
    if (item.kind === "local-path") summary.localPath += 1;
    else if (item.kind === "legacy-woodfish") summary.legacyWoodfish += 1;
    else if (item.kind === "muyu") summary.muyu += 1;
    else summary.external += 1;
  }
  return summary;
}

export function toMarkdownReport(findings: UrlFinding[]) {
  const s = summarizeFindings(findings);
  return [
    "# Image URL Report",
    "",
    `- Total: ${s.total}`,
    `- Local path: ${s.localPath}`,
    `- Legacy woodfishhhh: ${s.legacyWoodfish}`,
    `- Muyu img.woodfish.site: ${s.muyu}`,
    `- External hosts: ${s.external}`,
    "",
    "| kind | host | file | line | url |",
    "| --- | --- | --- | ---: | --- |",
    ...findings.map((i) => `| ${i.kind} | ${i.host || "-"} | ${i.file} | ${i.line} | ${i.url} |`),
  ].join("\n");
}

export function toCsvReport(findings: UrlFinding[]) {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [
    "kind,host,file,line,url",
    ...findings.map((i) =>
      [i.kind, i.host || "", i.file, String(i.line), i.url].map(esc).join(","),
    ),
  ].join("\n");
}
