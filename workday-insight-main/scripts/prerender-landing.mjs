/**
 * Post-build prerender for the standalone landing section pages.
 *
 * Vite emits a single dist/index.html whose <title>/<meta> describe the home
 * page. Crawlers hitting /pricing, /features, … would see those home-page tags
 * (the SPA only fixes them after JS runs). This script stamps a per-route copy
 * of index.html — correct title, description, canonical and og/twitter tags —
 * into dist/<route>/index.html so static hosts (Netlify/Cloudflare Pages serve
 * matching files before applying the _redirects SPA fallback) give every
 * landing URL crawl-ready metadata on first byte.
 *
 * Route metadata lives in src/landing/seo-meta.json — the same file the <Seo>
 * component uses at runtime. Edit only the JSON to change titles/descriptions.
 *
 * Runs automatically after `npm run build` (see package.json).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const meta = JSON.parse(readFileSync(join(root, "src", "landing", "seo-meta.json"), "utf8"));
const template = readFileSync(join(dist, "index.html"), "utf8");

const escapeHtml = (s) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Replaces one head tag, warning loudly if index.html no longer contains it. */
function replaceTag(html, label, pattern, buildReplacement) {
  if (!pattern.test(html)) {
    console.warn(`prerender-landing: could not find ${label} in dist/index.html — tag left as-is`);
    return html;
  }
  return html.replace(pattern, buildReplacement);
}

let written = 0;
for (const [route, { title, description }] of Object.entries(meta.routes)) {
  if (route === "/") continue; // dist/index.html already is the home page

  const t = escapeHtml(title);
  const d = escapeHtml(description);
  // Netlify serves dist/<route>/index.html at the trailing-slash URL (301s the
  // bare form). Canonical must be the 200 URL or Google reports "Page with
  // redirect" and skips indexing.
  const url = meta.origin + route + "/";

  let html = template;
  html = replaceTag(html, "<title>", /<title>[\s\S]*?<\/title>/, () => `<title>${t}</title>`);
  html = replaceTag(html, "meta description", /(<meta[^>]*name="description"[^>]*content=")[^"]*(")/, (_, a, b) => a + d + b);
  html = replaceTag(html, "canonical link", /(<link[^>]*rel="canonical"[^>]*href=")[^"]*(")/, (_, a, b) => a + url + b);
  html = replaceTag(html, "og:url", /(<meta[^>]*property="og:url"[^>]*content=")[^"]*(")/, (_, a, b) => a + url + b);
  html = replaceTag(html, "og:title", /(<meta[^>]*property="og:title"[^>]*content=")[^"]*(")/, (_, a, b) => a + t + b);
  html = replaceTag(html, "og:description", /(<meta[^>]*property="og:description"[^>]*content=")[^"]*(")/, (_, a, b) => a + d + b);
  html = replaceTag(html, "twitter:title", /(<meta[^>]*name="twitter:title"[^>]*content=")[^"]*(")/, (_, a, b) => a + t + b);
  html = replaceTag(html, "twitter:description", /(<meta[^>]*name="twitter:description"[^>]*content=")[^"]*(")/, (_, a, b) => a + d + b);

  const outDir = join(dist, ...route.replace(/^\//, "").split("/"));
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html);
  written++;
  console.log(`prerender-landing: ${route} → dist${route}/index.html`);
}
console.log(`prerender-landing: wrote ${written} section pages`);
