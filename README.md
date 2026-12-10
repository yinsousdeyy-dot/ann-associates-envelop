# Ann & Associates — Khmer New Year Digital Envelope (`ann-envelop`)

A lightweight, static, luxury Khmer New Year digital welcome envelope ("E-Theap") built with pure HTML, CSS, SVG, and HTML5 Canvas—ready for zero-build deployment on **Cloudflare Pages**.

## Features

- **Pure-CSS Woven Cotton Duck Canvas:** Multi-layered CSS basket-weave emerald cotton duck envelope with tailored gold saddle-stitching, curved Euro-flap geometry, Khmer silk inner liner, and hand-poured gold wax seal.
- **Smooth 3D Reveal & Surprise Confetti:** Tapping the gold wax seal unfolds the flap in 3D, glides the ivory card upward, bursts gold-leaf petals on an HTML5 `<canvas>`, and opens a full-screen bilingual Khmer New Year greeting poster.
- **Bilingual Khmer & English Link Generator:** Senders can enter the receiver's Khmer name, English name, and optional sender name to generate a personalized surprise link (`?km=...&en=...&from=...`, also compatible with `?to=` and `?name=`).
- **Mobile & Desktop Ready:** Uses `100dvh`, fluid `clamp()` typography (`Moul`, `Kantumruy Pro`, `Cinzel`), accessible `<dialog>` and keyboard focus handling, reduced-motion support, and Open Graph previews.

## Files

- `index.html` — Complete self-contained application
- `annlogo.png` — Ann & Associates brand header emblem & favicon
- `_headers` — Cloudflare Pages security headers (CSP, `X-Frame-Options`, `nosniff`) and asset caching

## Deploy Free on Cloudflare Pages

1. Connect this `ann-envelop` repository in **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Leave **Build command** blank and set **Build output directory** to `/` (root).
3. Click **Save and Deploy**.

### Example Personalized Link

```text
https://ann-envelop.pages.dev/?km=លោក%20សុខ%20ចន្ទ្រា&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates
```
