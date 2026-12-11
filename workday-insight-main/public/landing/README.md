# Landing page assets

Drop marketing images for the public landing page here. Files in `public/` are
served from the site root, so a file at `public/landing/hero.png` is reachable
at `/landing/hero.png`.

## Hero image

1. Generate the image (see the Gemini prompt shared during setup).
2. Save it here as `hero.png` (PNG, ideally a transparent or white background,
   ~4:3 / 16:10, at least 1200px wide).
3. In `src/landing/content.ts`, set:

   ```ts
   export const HERO_IMAGE: string = "/landing/hero.png";
   ```

The hero will then show your image instead of the built-in dashboard mock.
Leave `HERO_IMAGE` empty (`""`) to keep the animated mock.
