// Optimize the landing-page screenshots: resize to a sane max width and
// re-encode as WebP. The originals are full-resolution PNGs (~4–5 MB each),
// which made punchlog.space slow to load. WebP at a 1600px cap cuts them
// ~15–30× with no visible quality loss at the sizes they're displayed.
//
// Usage:  node scripts/optimize-landing-images.mjs
// Re-run any time the source PNGs change. Requires the dev dependency `sharp`.

import sharp from "sharp";
import { stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// Full-res source PNGs live OUTSIDE public/ so they aren't shipped in the build;
// optimized WebP is written into public/landing/ where the site references it.
const srcDir = join(root, "landing-assets");
const outDir = join(root, "public", "landing");

const TARGETS = ["punchloghero.png", "livepulse.png", "report.png", "screenshot.png"];
const MAX_WIDTH = 1600;
const QUALITY = 80;

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;

let before = 0;
let after = 0;

for (const file of TARGETS) {
  const input = join(srcDir, file);
  const output = join(outDir, file.replace(/\.png$/i, ".webp"));
  try {
    const srcSize = (await stat(input)).size;
    await sharp(input)
      .resize({ width: MAX_WIDTH, withoutEnlargement: true })
      .webp({ quality: QUALITY })
      .toFile(output);
    const outSize = (await stat(output)).size;
    before += srcSize;
    after += outSize;
    console.log(`${file.padEnd(22)} ${kb(srcSize).padStart(8)}  →  ${kb(outSize).padStart(8)}  (${(srcSize / outSize).toFixed(1)}× smaller)`);
  } catch (err) {
    console.error(`! ${file}: ${err.message}`);
  }
}

console.log(`\nTotal: ${kb(before)} → ${kb(after)}  (saved ${kb(before - after)})`);
