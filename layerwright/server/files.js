// File storage. Uploads are kept outside the web root under random names and
// are only ever served through an authorization check.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { PATHS, UPLOADS } from "./config.js";
import { get, run } from "./db.js";
import { parseSTL, measure, decimate, writeSTL } from "./stl.js";

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UPLOADS.maxBytes, files: 4, fields: 30 },
});

export class UserError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const extOf = (name) => path.extname(String(name)).slice(1).toLowerCase();

const MAGIC = {
  png: (b) => b.subarray(0, 4).toString("hex") === "89504e47",
  jpg: (b) => b.subarray(0, 2).toString("hex") === "ffd8",
  jpeg: (b) => b.subarray(0, 2).toString("hex") === "ffd8",
  webp: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
  pdf: (b) => b.subarray(0, 4).toString("latin1") === "%PDF",
};

// allowed: list of extensions accepted for this upload slot.
export function saveFile({ buffer, originalName, kind, ownerId = null, allowed }) {
  const ext = extOf(originalName);
  if (!allowed.includes(ext)) throw new UserError(`That file type isn't accepted here. Use ${allowed.map((e) => "." + e).join(", ")}.`);
  if (!buffer?.length) throw new UserError("That file is empty.");
  if (MAGIC[ext] && !MAGIC[ext](buffer)) throw new UserError("That file doesn't look like a real ." + ext + " file.");

  let metrics = null;
  let tris = null;
  if (ext === "stl") {
    try {
      tris = parseSTL(buffer);
      const m = measure(tris);
      if (!m.triangles || !(m.volumeCm3 > 0)) throw new Error("Model has no volume");
      metrics = { triangles: m.triangles, volumeCm3: m.volumeCm3, areaCm2: m.areaCm2, size: m.size };
    } catch (e) {
      throw new UserError(`We couldn't read that STL (${e.message}). Re-export it and try again.`);
    }
  }
  const stored = `${crypto.randomBytes(16).toString("hex")}.${ext}`;
  fs.writeFileSync(path.join(PATHS.files, stored), buffer, { flag: "wx" });
  const name = path.basename(String(originalName)).replace(/[^\w.\- ()]/g, "_").slice(0, 120) || `file.${ext}`;
  const info = run(
    "INSERT INTO files (stored_name, original_name, ext, size, kind, owner_id, metrics) VALUES (?, ?, ?, ?, ?, ?, ?)",
    stored, name, ext, buffer.length, kind, ownerId, metrics ? JSON.stringify(metrics) : null,
  );
  return { file: fileRow(Number(info.lastInsertRowid)), tris };
}

// Low-resolution stand-in for a model that is for sale.
export function savePreview(tris, originalName) {
  const low = decimate(tris);
  const buffer = writeSTL(low.tris, "Layerwright preview", low.normals);
  return saveFile({ buffer, originalName: originalName.replace(/\.stl$/i, "") + "-preview.stl", kind: "product_preview", allowed: ["stl"] }).file;
}

export function fileRow(id) {
  const f = get("SELECT * FROM files WHERE id = ?", id);
  if (f) f.metrics = f.metrics ? JSON.parse(f.metrics) : null;
  return f;
}

export const fileView = (f) => f && { id: f.id, name: f.original_name, ext: f.ext, size: f.size, kind: f.kind, metrics: f.metrics, createdAt: f.created_at };

const TYPES = { stl: "model/stl", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", pdf: "application/pdf" };

export function sendStored(res, f, { inline = false } = {}) {
  const full = path.join(PATHS.files, path.basename(f.stored_name));
  if (!fs.existsSync(full)) throw new UserError("File is missing from storage.", 404);
  res.setHeader("Content-Type", TYPES[f.ext] || "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const safe = f.original_name.replace(/[^\x20-\x7e]|["\\]/g, "_");
  res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${safe}"`);
  res.setHeader("Cache-Control", inline ? "public, max-age=3600" : "private, no-store");
  fs.createReadStream(full).pipe(res);
}

export function deleteStored(id) {
  const f = get("SELECT stored_name FROM files WHERE id = ?", id);
  if (!f) return;
  run("DELETE FROM files WHERE id = ?", id);
  fs.rmSync(path.join(PATHS.files, path.basename(f.stored_name)), { force: true });
}
