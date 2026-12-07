import type Database from "better-sqlite3";
import { Hono } from "hono";
import { nanoid } from "nanoid";
import pino from "pino";

import type { AppEnv } from "./env.js";
import { jsonError, KnownApiError, rateLimitMiddleware, type AppBindings } from "./http.js";
import { InMemoryRateLimiter } from "./rate-limit.js";
import { createImageBedRepo } from "./repo.js";
import { createAdminRoutes } from "./routes/admin-routes.js";
import { createAuthRoutes } from "./routes/auth-routes.js";
import { createImageRoutes } from "./routes/images-routes.js";
import { KeyedAsyncLock } from "./storage.js";

export interface CreateAppOptions {
  db: Database.Database;
  env: AppEnv;
  logger?: pino.Logger;
}

export function createApp(options: CreateAppOptions) {
  const app = new Hono<AppBindings>();
  const logger =
    options.logger ??
    pino({
      name: "muyu-image-bed-api",
      level: options.env.nodeEnv === "production" ? "info" : "debug",
    });
  const repo = createImageBedRepo(options.db);
  const rateLimiter = new InMemoryRateLimiter();
  const contentLock = new KeyedAsyncLock();

  app.use("*", async (c, next) => {
    c.set("db", options.db);
    c.set("repo", repo);
    c.set("env", options.env);
    c.set("logger", logger);
    c.set("contentLock", contentLock);
    c.set("auth", null);
    c.set("requestId", `req_${nanoid(12)}`);
    const startedAt = Date.now();
    await next();
    logger.info(
      {
        elapsedMs: Date.now() - startedAt,
        method: c.req.method,
        path: c.req.path,
        requestId: c.get("requestId"),
        status: c.res.status,
      },
      "request",
    );
  });

  app.use("/api/upload", async (c, next) => {
    const contentLength = Number(c.req.header("content-length") ?? "0");
    if (Number.isFinite(contentLength) && contentLength > options.env.maxUploadBytes) {
      return jsonError(c, 413, "UPLOAD_TOO_LARGE", "File exceeds upload limit.");
    }
    await next();
  });

  app.use(
    "/api/upload",
    rateLimitMiddleware(rateLimiter, "upload", (env) => env.rateLimitUploadMax),
  );
  app.use(
    "/api/upload/precheck",
    rateLimitMiddleware(rateLimiter, "upload", (env) => env.rateLimitUploadMax),
  );
  app.use(
    "/api/register",
    rateLimitMiddleware(rateLimiter, "register", (env) => env.rateLimitRegisterMax),
  );

  app.onError((error, c) => {
    if (error instanceof KnownApiError) {
      return jsonError(c, error.status, error.code, error.message);
    }
    logger.error({ error, requestId: c.get("requestId") }, "unhandled error");
    return jsonError(c, 500, "INTERNAL_ERROR", "Internal server error.");
  });

  app.route("/", createAuthRoutes());
  app.route("/", createImageRoutes());
  app.route("/", createAdminRoutes());

  return app;
}
