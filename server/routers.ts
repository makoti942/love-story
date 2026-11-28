import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { publicProcedure, router } from "./_core/trpc";
import { getDb } from "./db";
import { sql } from "drizzle-orm";
import type { Request, Response } from "express";

const COOKIE = "our_space_session";
const IMAGE_LIMIT_BYTES = 180 * 1024;
const IMAGE_STORAGE_LIMIT_BYTES = 2 * 1024 * 1024;
const IMAGE_DATA_URL_LIMIT = 250_000;
const secret = () => "YANIFER2007";
const sign = (value: string) =>
  createHmac("sha256", secret()).update(value).digest("hex");

function valid(req: Request) {
  const token =
    req.cookies?.[COOKIE] ||
    req.headers.cookie
      ?.split(";")
      .map((value) => value.trim())
      .find((value) => value.startsWith(`${COOKIE}=`))
      ?.slice(COOKIE.length + 1);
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

function setCookie(res: Response) {
  const expires = String(Date.now() + 1000 * 60 * 60 * 24 * 30);
  res.cookie(COOKIE, `${expires}.${sign(expires)}`, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: 1000 * 60 * 60 * 24 * 30,
  });
}

async function ensureTable() {
  const db = await getDb();
  if (!db) throw new Error("Database not configured");
  await db.execute(
    sql`CREATE TABLE IF NOT EXISTS couple_content (id VARCHAR(64) PRIMARY KEY, payload JSON NOT NULL, updatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP)`,
  );
}

const mediaSchema = z
  .string()
  .max(IMAGE_DATA_URL_LIMIT)
  .refine(
    (value) =>
      !value.startsWith("data:") ||
      /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value),
    "Uploaded photos must be compressed JPEG images.",
  )
  .optional();

const itemSchema = z.object({
  id: z.string().max(64),
  kind: z.enum(["memory", "letter", "note", "bucket", "date"]),
  title: z.string().max(160),
  body: z.string().max(10_000),
  date: z.string().max(32),
  meta: z.string().max(300).optional(),
  done: z.boolean().optional(),
  until: z.string().max(32).optional(),
  media: mediaSchema,
});

async function load() {
  await ensureTable();
  const db = await getDb();
  const rows = await db!.execute(sql`SELECT id,payload FROM couple_content`);
  const records = Array.isArray(rows)
    ? (rows as unknown as [Array<{ id: string; payload: unknown }>, unknown])[0]
    : [];
  const data: Record<string, any> = {};
  for (const record of records || []) {
    data[record.id] =
      typeof record.payload === "string"
        ? JSON.parse(record.payload)
        : record.payload;
  }
  return data;
}

async function store(id: string, payload: unknown) {
  await ensureTable();
  const db = await getDb();
  await db!.execute(
    sql`INSERT INTO couple_content (id,payload) VALUES (${id},${JSON.stringify(payload)}) ON DUPLICATE KEY UPDATE payload=VALUES(payload)`,
  );
}

function storedImageBytes(media?: string) {
  if (!media?.startsWith("data:image/jpeg;base64,")) return 0;
  const encoded = media.slice("data:image/jpeg;base64,".length);
  const bytes = Buffer.from(encoded, "base64").byteLength;
  if (bytes > IMAGE_LIMIT_BYTES) {
    throw new Error("Each photo must be 180 KiB or smaller after compression.");
  }
  return bytes;
}

export const appRouter = router({
  system: router({}),
  auth: router({
    me: publicProcedure.query(({ ctx }) => ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      ctx.res.clearCookie(COOKIE, {
        httpOnly: true,
        secure: true,
        sameSite: "none",
        path: "/",
      });
      return { success: true as const };
    }),
  }),
  couple: router({
    status: publicProcedure.query(({ ctx }) => ({ unlocked: valid(ctx.req) })),
    unlock: publicProcedure
      .input(z.object({ passcode: z.string().min(1).max(128) }))
      .mutation(({ ctx, input }) => {
        const configured = "YANIFER2007";
        const supplied = Buffer.from(input.passcode);
        const expected = Buffer.from(configured);
        if (
          supplied.length !== expected.length ||
          !timingSafeEqual(supplied, expected)
        ) {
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
        path: "/",
      });
      return { unlocked: false };
    }),
    list: publicProcedure.query(async ({ ctx }) => {
      if (!valid(ctx.req)) throw new Error("Locked");
      const data = await load();
      return { items: data.items || [], note: data.note || "" };
    }),
    save: publicProcedure
      .input(z.object({ item: itemSchema }))
      .mutation(async ({ ctx, input }) => {
        if (!valid(ctx.req)) throw new Error("Locked");
        const data = await load();
        const items = (data.items || []) as z.infer<typeof itemSchema>[];
        const index = items.findIndex((item) => item.id === input.item.id);
        if (index >= 0) items[index] = input.item;
        else items.unshift(input.item);

        const imageBytes = items.reduce(
          (total, item) => total + storedImageBytes(item.media),
          0,
        );
        if (imageBytes > IMAGE_STORAGE_LIMIT_BYTES) {
          throw new Error(
            "Yanifer's private photo space is full (2 MiB total). Remove an older photo before adding another.",
          );
        }

        data.items = items;
        await store("shared", data);
        return { ok: true };
      }),
  }),
});

export type AppRouter = typeof appRouter;
