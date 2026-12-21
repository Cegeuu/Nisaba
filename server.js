// Production server: Express in front of the React Router request handler.
// It sets the security headers (strict CSP with a nonce per request), checks
// the Origin of every state-changing request, and serves built assets.
import { randomBytes } from "node:crypto";
import express from "express";
import compression from "compression";
import helmet from "helmet";
import { createRequestHandler } from "@react-router/express";

const isProduction = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? (isProduction ? "0.0.0.0" : "127.0.0.1");
const appOrigin = (process.env.APP_ORIGIN ?? "").replace(/\/$/, "");
if (!appOrigin) {
  console.error("APP_ORIGIN must be set (e.g. https://nisaba.anneliesweyts.be)");
  process.exit(1);
}

const app = express();
app.disable("x-powered-by");
// Caddy on the same host is the only proxy we trust for the client address.
app.set("trust proxy", process.env.TRUST_PROXY ?? "loopback, uniquelocal");

app.use((req, res, next) => {
  res.locals.cspNonce = randomBytes(16).toString("base64");
  next();
});

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'self'"],
        // Vite's dev server injects inline scripts and a websocket; production stays strict.
        "script-src": isProduction
          ? [(_req, res) => `'nonce-${res.locals.cspNonce}'`, "'strict-dynamic'"]
          : ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
        "style-src": isProduction ? ["'self'"] : ["'self'", "'unsafe-inline'"],
        "img-src": ["'self'", "data:", "blob:"],
        "font-src": ["'self'"],
        "connect-src": isProduction ? ["'self'"] : ["'self'", "ws:"],
        "object-src": ["'none'"],
        "base-uri": ["'none'"],
        "frame-ancestors": ["'none'"],
        "form-action": ["'self'"],
        ...(appOrigin.startsWith("https:") ? { "upgrade-insecure-requests": [] } : {}),
      },
    },
    strictTransportSecurity: appOrigin.startsWith("https:") ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
    referrerPolicy: { policy: "same-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    crossOriginResourcePolicy: { policy: "same-origin" },
    crossOriginEmbedderPolicy: false,
  }),
);
app.use((_req, res, next) => {
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()");
  next();
});

// CSRF, first line: state-changing requests must come from our own origin.
// (Second line: SameSite=Strict cookies. Third: per-session form tokens.)
app.use((req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.get("origin");
  const site = req.get("sec-fetch-site");
  if (origin === appOrigin || (!origin && site === "same-origin")) return next();
  res.status(403).type("text/plain").send("Cross-origin request blocked");
});

app.use(compression());

if (isProduction) {
  app.use("/assets", express.static("build/client/assets", { immutable: true, maxAge: "1y", index: false }));
  app.use(express.static("build/client", { maxAge: "1h", index: false }));
  const build = await import("./build/server/index.js");
  app.all(
    "*splat",
    createRequestHandler({
      build,
      getLoadContext: (req, res) => ({ cspNonce: res.locals.cspNonce, ip: req.ip ?? null }),
    }),
  );
} else {
  const vite = await import("vite");
  const viteDev = await vite.createServer({ server: { middlewareMode: true } });
  app.use(viteDev.middlewares);
  app.all("*splat", async (req, res, next) => {
    try {
      const build = await viteDev.ssrLoadModule("virtual:react-router/server-build");
      return createRequestHandler({
        build,
        getLoadContext: () => ({ cspNonce: res.locals.cspNonce, ip: req.ip ?? null }),
      })(req, res, next);
    } catch (e) {
      next(e);
    }
  });
}

app.use((err, _req, res, _next) => {
  console.error(err instanceof Error ? err.message : "request failed");
  res.status(500).type("text/plain").send("Something went wrong");
});

app.listen(port, host, () => console.log(`Nisaba listening on http://${host}:${port}`));
