# Ann & Associates — New Year's Eve 2026 / Welcome 2027 Digital Envelope

A lightweight, static luxury **International New Year's Eve (31 December 2026 → 2027)** digital welcome envelope built with pure HTML, CSS, SVG, and HTML5 Canvas—deployed free on Cloudflare.

## Features

- **Pure-CSS Woven Cotton Duck Canvas:** Multi-layered CSS basket-weave emerald cotton duck envelope with tailored gold saddle-stitching, curved Euro-flap geometry, silk inner liner, and hand-poured metallic gold wax seal.
- **Smooth 3D Reveal & Surprise Confetti:** Tapping the gold wax seal unfolds the flap in 3D, glides the ivory card upward, bursts gold-leaf petals on an HTML5 `<canvas>`, and opens a full-screen bilingual New Year 2027 greeting poster.
- **Bilingual Khmer & English Link Generator:** Senders can enter the receiver's Khmer name, English name, and optional sender name to generate a personalized surprise link (`?km=...&en=...&from=...`, also compatible with `?to=` and `?name=`).
- **Envelope Link Preview (`envelope-preview.jpg`):** Configured via Open Graph (`og:image`) so sharing the link on Telegram or Messenger previews the sealed luxury emerald-and-gold envelope instead of the firm logo.

## Files

- `index.html` — Complete self-contained application
- `annlogo.png` — Ann & Associates website header emblem
- `envelope-preview.jpg` — 1200×630 Open Graph luxury envelope thumbnail for Telegram/Messenger link previews
- `_headers` — Security headers (CSP, `X-Frame-Options`, `nosniff`) and asset caching

## Example Personalized Link

```text
https://ann-associates-envelop.yinsousdeyy.workers.dev/?km=លោក%20សុខ%20ចន្ទ្រា&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates
```
