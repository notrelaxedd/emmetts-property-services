// Accounts and sessions. Passwords are scrypt-hashed; a session is a random
// token kept in an httpOnly cookie, with only its SHA-256 stored server-side.
import crypto from "node:crypto";
import { get, run } from "./db.js";

const COOKIE = "lw_session";
const SESSION_DAYS = 30;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export function verifyPassword(password, stored) {
  const [scheme, saltHex, keyHex] = String(stored).split("$");
  if (scheme !== "scrypt" || !saltHex || !keyHex) return false;
  const key = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64);
  const want = Buffer.from(keyHex, "hex");
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expires = Date.now() + SESSION_DAYS * 86400_000;
  run("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)", sha(token), userId, expires);
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: SESSION_DAYS * 86400_000,
    path: "/",
  });
}

export function endSession(req, res) {
  const token = readCookie(req);
  if (token) run("DELETE FROM sessions WHERE token_hash = ?", sha(token));
  res.clearCookie(COOKIE, { path: "/" });
}

function readCookie(req) {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}

export function loadUser(req, _res, next) {
  req.user = null;
  const token = readCookie(req);
  if (token) {
    const row = get(
      `SELECT u.id, u.email, u.name, u.role, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      sha(token),
    );
    if (row && row.expires_at > Date.now()) req.user = { id: row.id, email: row.email, name: row.name, role: row.role };
  }
  next();
}

export function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in to continue." });
  next();
}

export function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "Please sign in to continue." });
  if (req.user.role !== "admin") return res.status(403).json({ error: "Staff only." });
  next();
}

// Cross-site request guard: a state-changing request must come from our own
// origin. Paired with SameSite=Lax cookies.
export function sameOrigin(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { host = null; }
    if (host !== req.headers.host) return res.status(403).json({ error: "Cross-site request blocked." });
  }
  next();
}

// Small in-memory limiter for sign-in and sign-up attempts.
const hits = new Map();
export function rateLimit(max, windowMs) {
  return (req, res, next) => {
    const key = `${req.path}:${req.ip}`;
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    list.push(now);
    hits.set(key, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    next();
  };
}
