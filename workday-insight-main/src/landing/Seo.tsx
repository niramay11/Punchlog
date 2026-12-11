import { useEffect } from "react";
import seoMeta from "./seo-meta.json";

/**
 * Per-route head metadata for the landing pages, driven by `seo-meta.json`
 * (the same file `scripts/prerender-landing.mjs` uses to stamp static HTML at
 * build time — keep them in sync by editing only the JSON).
 *
 * This component covers client-side navigations: the prerendered HTML already
 * carries the right tags on first load, but once the SPA takes over, moving
 * between /, /pricing, /features… would otherwise keep stale metadata.
 * Restores the previous values on unmount so the admin app keeps its defaults.
 */

/** Updates one existing head tag's attribute and returns an undo function. */
function setHeadAttr(selector: string, attr: "content" | "href", value: string): () => void {
  const el = document.head.querySelector(selector);
  if (!el) return () => {};
  const prev = el.getAttribute(attr);
  el.setAttribute(attr, value);
  return () => {
    if (prev !== null) el.setAttribute(attr, prev);
  };
}

export function Seo({ path }: { path: string }) {
  useEffect(() => {
    const meta = seoMeta.routes[path as keyof typeof seoMeta.routes];
    if (!meta) return;
    // Trailing slash matches the URL Netlify serves with a 200 (bare form 301s)
    // — keep in sync with scripts/prerender-landing.mjs.
    const url = seoMeta.origin + (path === "/" ? "/" : path + "/");

    const prevTitle = document.title;
    document.title = meta.title;
    const restores = [
      setHeadAttr('meta[name="description"]', "content", meta.description),
      setHeadAttr('link[rel="canonical"]', "href", url),
      setHeadAttr('meta[property="og:url"]', "content", url),
      setHeadAttr('meta[property="og:title"]', "content", meta.title),
      setHeadAttr('meta[property="og:description"]', "content", meta.description),
      setHeadAttr('meta[name="twitter:title"]', "content", meta.title),
      setHeadAttr('meta[name="twitter:description"]', "content", meta.description),
    ];

    return () => {
      document.title = prevTitle;
      restores.forEach((restore) => restore());
    };
  }, [path]);

  return null;
}
