import { access, mkdir, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import Database from "better-sqlite3";

import type { AppEnv } from "./env.js";

export interface DatabaseContext {
  db: Database.Database;
  close: () => void;
}

export async function createDatabaseContext(env: AppEnv): Promise<DatabaseContext> {
  await mkdir(path.dirname(env.sqlitePath), { recursive: true });
  const db = new Database(env.sqlitePath);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("mmap_size = 268435456");
  db.pragma("temp_store = MEMORY");
  db.pragma("cache_size = -16000");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");

  await runMigrations(db);

  return {
    db,
    close: () => db.close(),
  };
}

async function resolveMigrationsDir() {
  const cwdDir = path.resolve(process.cwd(), "migrations");
  try {
    await access(cwdDir);
    return cwdDir;
  } catch {
    return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "migrations");
  }
}

async function runMigrations(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const migrationsDir = await resolveMigrationsDir();
  const files = (await readdir(migrationsDir)).filter((name) => name.endsWith(".sql")).sort();
  const hasMigration = db.prepare("SELECT 1 FROM _migrations WHERE id = ?").pluck();
  const markMigration = db.prepare(
    "INSERT INTO _migrations (id, applied_at) VALUES (?, datetime('now'))",
  );

  const applyMigration = db.transaction((file: string, sql: string) => {
    db.exec(sql);
    markMigration.run(file);
  });

  for (const file of files) {
    if (hasMigration.get(file)) {
      continue;
    }

    const sql = await readFile(path.join(migrationsDir, file), "utf8");
    applyMigration(file, sql);
  }
}
