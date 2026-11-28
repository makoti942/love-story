import express from "express";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../server/routers";
import { createContext } from "../server/_core/context";
import { publicPlatformScript } from "../server/_core/publicConfig";

const app = express();
app.use(express.json({ limit: "1mb" }));

// Vercel rewrites /api/* to this stable function and puts the original route in
// __route. Restore the original Express URL so tRPC sees its normal endpoint.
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
app.get("/api/platform/config.js", (_req, res) =>
  res
    .set("Cache-Control", "no-store")
    .type("application/javascript")
    .send(publicPlatformScript()),
);
app.use(
  "/api/trpc",
  createExpressMiddleware({ router: appRouter, createContext }),
);

export default app;
