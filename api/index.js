// server/vercel-api.ts
import express from "express";
import {
  createExpressMiddleware
} from "@trpc/server/adapters/express";

// server/routers.ts
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

// shared/const.ts
var ONE_YEAR_MS = 1e3 * 60 * 60 * 24 * 365;
var UNAUTHED_ERR_MSG = "Please login (10001)";
var NOT_ADMIN_ERR_MSG = "You do not have required permission (10002)";

// server/_core/trpc.ts
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
var t = initTRPC.context().create({
  transformer: superjson
});
var router = t.router;
var publicProcedure = t.procedure;
var requireUser = t.middleware(async (opts) => {
  const { ctx, next } = opts;
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }
  return next({
    ctx: {
      ...ctx,
      user: ctx.user
    }
  });
});
var protectedProcedure = t.procedure.use(requireUser);
var adminProcedure = t.procedure.use(
  t.middleware(async (opts) => {
    const { ctx, next } = opts;
    if (!ctx.user || ctx.user.role !== "admin") {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }
    return next({
      ctx: {
        ...ctx,
        user: ctx.user
      }
    });
  })
);

// server/db.ts
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";

// drizzle/schema.ts
import { int, mysqlEnum, mysqlTable, text, timestamp, varchar } from "drizzle-orm/mysql-core";
var users = mysqlTable("users", {
  /**
   * Surrogate primary key. Auto-incremented numeric value managed by the database.
   * Use this for relations between tables.
   */
  id: int("id").autoincrement().primaryKey(),
  /** Manus OAuth identifier (openId) returned from the OAuth callback. Unique per user. */
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull()
});

// server/db.ts
var IDLE_TIMEOUT_MS = 24e4;
var CONNECTION_LOST_CODES = /* @__PURE__ */ new Set(["PROTOCOL_CONNECTION_LOST", "ECONNRESET", "EPIPE"]);
function isConnectionLost(error) {
  const code = error?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}
function isReadStatement(query) {
  const sql2 = typeof query === "string" ? query : query?.sql;
  return typeof sql2 === "string" && /^\s*(select|show)\b/i.test(sql2);
}
function createDb(uri) {
  const pool = mysql.createPool({
    uri,
    connectionLimit: 10,
    // mysql2 closes idle connections only when maxIdle is below connectionLimit.
    maxIdle: 5,
    idleTimeout: IDLE_TIMEOUT_MS
  });
  for (const method of ["query", "execute"]) {
    const run = pool[method].bind(pool);
    const runWithRetry = async (...args) => {
      try {
        return await run(...args);
      } catch (error) {
        if (!isReadStatement(args[0]) || !isConnectionLost(error)) throw error;
        return run(...args);
      }
    };
    Object.assign(pool, { [method]: runWithRetry });
  }
  return drizzle(pool);
}
var _db = null;
async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = createDb(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// server/routers.ts
import { sql } from "drizzle-orm";
var COOKIE = "our_space_session";
var IMAGE_LIMIT_BYTES = 180 * 1024;
var IMAGE_STORAGE_LIMIT_BYTES = 2 * 1024 * 1024;
var IMAGE_DATA_URL_LIMIT = 25e4;
var secret = () => "YANIFER2007";
var sign = (value) => createHmac("sha256", secret()).update(value).digest("hex");
function valid(req) {
  const token = req.cookies?.[COOKIE] || req.headers.cookie?.split(";").map((value) => value.trim()).find((value) => value.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!token || !secret()) return false;
  const [expires, signature] = decodeURIComponent(token).split(".");
  if (!expires || !signature || Number(expires) < Date.now()) return false;
  const expected = sign(expires);
  try {
    return timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  } catch {
    return false;
  }
}
function setCookie(res) {
  const expires = String(Date.now() + 1e3 * 60 * 60 * 24 * 30);
  res.cookie(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: 1e3 * 60 * 60 * 24 * 30
  });
}
async function ensureTable() {
  const db = await getDb();
  if (!db) throw new Error("Database not configured");
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS couple_content (id VARCHAR(64) PRIMARY KEY, payload JSON NOT NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`
  );
}
var mediaSchema = z.string().max(IMAGE_DATA_URL_LIMIT).refine(
  (value) => !value.startsWith("data:") || /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value),
  "Uploaded photos must be compressed JPEG images."
).optional();
var itemSchema = z.object({
  id: z.string().max(64),
  kind: z.enum(["memory", "letter", "note", "bucket", "date"]),
  title: z.string().max(160),
  body: z.string().max(1e4),
  date: z.string().max(32),
  meta: z.string().max(300).optional(),
  done: z.boolean().optional(),
  until: z.string().max(32).optional(),
  media: mediaSchema
});
async function load() {
  await ensureTable();
  const db = await getDb();
  const rows = await db.execute(sql`SELECT id,payload FROM couple_content`);
  const records = Array.isArray(rows) ? rows[0] : [];
  const data = {};
  for (const record of records || []) {
    data[record.id] = typeof record.payload === "string" ? JSON.parse(record.payload) : record.payload;
  }
  return data;
}
async function store(id, payload) {
  await ensureTable();
  const db = await getDb();
  await db.execute(
    sql`INSERT INTO couple_content (id,payload) VALUES (${id},${JSON.stringify(payload)}) ON DUPLICATE KEY UPDATE payload=VALUES(payload)`
  );
}
function storedImageBytes(media) {
  if (!media?.startsWith("data:image/jpeg;base64,")) return 0;
  const encoded = media.slice("data:image/jpeg;base64,".length);
  const bytes = Buffer.from(encoded, "base64").byteLength;
  if (bytes > IMAGE_LIMIT_BYTES) {
    throw new Error("Each photo must be 180 KiB or smaller after compression.");
  }
  return bytes;
}
var appRouter = router({
  system: router({}),
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      ctx.res.clearCookie(COOKIE, {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        path: "/"
      });
      return { success: true };
    })
  }),
  couple: router({
    status: publicProcedure.query(({ ctx }) => ({ unlocked: valid(ctx.req) })),
    unlock: publicProcedure.input(z.object({ passcode: z.string().min(1).max(128) })).mutation(({ ctx, input }) => {
      const configured = "YANIFER2007";
      const supplied = Buffer.from(input.passcode);
      const expected = Buffer.from(configured);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        throw new Error("Incorrect passcode");
      }
      setCookie(ctx.res);
      return { unlocked: true };
    }),
    lock: publicProcedure.mutation(({ ctx }) => {
      ctx.res.clearCookie(COOKIE, {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        path: "/"
      });
      return { unlocked: false };
    }),
    list: publicProcedure.query(async ({ ctx }) => {
      if (!valid(ctx.req)) throw new Error("Locked");
      const data = await load();
      return { items: data.items || [], note: data.note || "" };
    }),
    save: publicProcedure.input(z.object({ item: itemSchema })).mutation(async ({ ctx, input }) => {
      if (!valid(ctx.req)) throw new Error("Locked");
      const data = await load();
      const items = data.items || [];
      const index = items.findIndex((item) => item.id === input.item.id);
      if (index >= 0) items[index] = input.item;
      else items.unshift(input.item);
      const imageBytes = items.reduce(
        (total, item) => total + storedImageBytes(item.media),
        0
      );
      if (imageBytes > IMAGE_STORAGE_LIMIT_BYTES) {
        throw new Error(
          "Yanifer's private photo space is full (2 MiB total). Remove an older photo before adding another."
        );
      }
      data.items = items;
      await store("shared", data);
      return { ok: true };
    })
  })
});

// server/_core/publicConfig.ts
function publicPlatformConfig(env = process.env) {
  return {
    projectId: env.MANUS_PROJECT_ID ?? "",
    oauthPortalUrl: env.MANUS_OAUTH_PORTAL_URL ?? "",
    apiUrl: env.MANUS_API_URL ?? "",
    apiBrowserKey: env.MANUS_API_BROWSER_KEY ?? ""
  };
}
function publicPlatformScript(env = process.env) {
  const json = JSON.stringify(publicPlatformConfig(env)).replaceAll("<", "\\u003c");
  return `window.__MANUS_CONFIG__=${json};`;
}

// server/vercel-api.ts
var createCoupleContext = ({ req, res }) => ({
  req,
  res,
  user: null
});
var app = express();
app.use(express.json({ limit: "1mb" }));
app.use((req, res, next) => {
  const route = req.query.__route;
  if (typeof route !== "string") return next();
  if (!/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(route)) {
    return res.status(400).json({ error: "Invalid API route" });
  }
  const rewrittenUrl = new URL(req.url, "https://yanifer.invalid");
  rewrittenUrl.searchParams.delete("__route");
  req.url = `/api/${route}${rewrittenUrl.search}`;
  next();
});
app.get("/api/health", (_req, res) => res.status(200).json({ status: "ok" }));
app.get(
  "/api/platform/config.js",
  (_req, res) => res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript())
);
app.use(
  "/api/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext: createCoupleContext
  })
);
var vercel_api_default = app;
export {
  vercel_api_default as default
};
