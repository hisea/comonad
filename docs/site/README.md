# comonad.app

Static marketing site for [Comonad](https://comonad.app). Zero build step—serve or deploy this directory directly on Cloudflare Pages, Vercel, Netlify, or GitHub Pages.

## Structure

- `index.html` — Bilingual (EN / 中文) landing page (Paper Light default with live Night Dark toggle, 7 illustrated feature sections, 120 Hz benchmarks, and interactive themes preview).
- `assets/favicon.svg` — Adaptive light/dark Margin Mark favicon.
- `assets/apple-touch-icon.png` — 180×180 touch icon.
- `assets/og-image.png` — 1200×630 Open Graph / social share card.

## Deploy

- **Cloudflare Pages / Netlify / Vercel**: set the publish directory to `docs/site` with no build command.
- **Local preview**: `python3 -m http.server 8080 -d docs/site` and open `http://localhost:8080`.
