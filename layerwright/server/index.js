// Layerwright server: JSON API under /api, the storefront at /, staff at /admin.
import crypto from "node:crypto";
import path from "node:path";
import express from "express";
import multer from "multer";
import { BRAND, PATHS } from "./config.js";
import { get, run } from "./db.js";
import { hashPassword, loadUser, requireAdmin, sameOrigin } from "./auth.js";
import { UserError } from "./files.js";
import { seedCatalog } from "./seed.js";
import { shop } from "./shop.js";
import { admin } from "./admin.js";

export const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY) app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  );
  next();
});

app.use("/api", sameOrigin, express.json({ limit: "200kb" }), loadUser);
app.use("/api/admin", requireAdmin, admin);
app.use("/api", shop);
app.use("/api", (_req, res) => res.status(404).json({ error: "Not found." }));

app.use(express.static(PATHS.public, { extensions: ["html"], maxAge: process.env.NODE_ENV === "production" ? "1h" : 0 }));
app.get(/^\/admin(\/.*)?$/, (_req, res) => res.sendFile(path.join(PATHS.public, "admin.html")));
app.get(/.*/, (req, res, next) => {
  if (path.extname(req.path)) return next(); // a missing asset is a 404, not the app shell
  res.sendFile(path.join(PATHS.public, "index.html"));
});

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof UserError) return res.status(err.status).json({ error: err.message });
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: err.code === "LIMIT_FILE_SIZE" ? "That file is too large. The limit is 60 MB." : "Upload failed. Try again." });
  }
  if (err?.type === "entity.parse.failed" || err?.type === "entity.too.large") return res.status(400).json({ error: "Bad request." });
  console.error(err);
  res.status(500).json({ error: "Something went wrong on our side. Try again." });
});

// First run: make sure there is a staff account and a catalog.
export function bootstrap() {
  if (!get("SELECT 1 AS x FROM users WHERE role = 'admin'")) {
    const email = (process.env.ADMIN_EMAIL || "admin@layerwright.local").toLowerCase();
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString("base64url");
    run("INSERT INTO users (email, name, pass_hash, role) VALUES (?, 'Shop Admin', ?, 'admin')", email, hashPassword(password));
    console.log(`\n  Staff account created\n    email:    ${email}\n    password: ${process.env.ADMIN_PASSWORD ? "(from ADMIN_PASSWORD)" : password}\n  Save this now. It is not shown again.\n`);
  }
  const seeded = seedCatalog();
  if (seeded) console.log(`  Seeded ${seeded} starter catalog parts.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  bootstrap();
  const port = Number(process.env.PORT) || 4000;
  app.listen(port, () => console.log(`  ${BRAND.name} running at http://localhost:${port}  (staff: /admin)`));
}
