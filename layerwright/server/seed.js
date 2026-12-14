// Fills an empty shop with the starter catalog. Every model is generated from
// code (see meshgen.js), so the shop owns the designs it sells.
import { get, run } from "./db.js";
import { saveFile, savePreview } from "./files.js";
import { PARTS, STARTER_CATALOG } from "./meshgen.js";
import { writeSTL } from "./stl.js";

export function seedCatalog() {
  if (get("SELECT COUNT(*) AS n FROM products").n > 0) return 0;
  for (const p of STARTER_CATALOG) {
    const tris = PARTS[p.slug]();
    const { file } = saveFile({ buffer: writeSTL(tris, `Layerwright ${p.name}`), originalName: `${p.slug}.stl`, kind: "product_model", allowed: ["stl"] });
    const preview = savePreview(tris, `${p.slug}.stl`);
    run(
      `INSERT INTO products (slug, name, tagline, description, category, file_price_cents, print_price_cents, model_file_id, preview_file_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      p.slug, p.name, p.tagline, p.description, p.category, p.file, p.print, file.id, preview.id,
    );
  }
  return STARTER_CATALOG.length;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const n = seedCatalog();
  console.log(n ? `Seeded ${n} catalog parts.` : "Catalog already has products; nothing to do.");
}
