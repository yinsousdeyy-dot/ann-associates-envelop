# Ann & Associates — New Year's Eve 2026 / Welcome 2027 Digital Envelope

A lightweight, static luxury **International New Year's Eve (31 December 2026 → 2027)** digital welcome envelope built with pure HTML, CSS, SVG, and HTML5 Canvas—deployed free on Cloudflare.

## Features

- **3 Firm-Branded Envelope Themes & Styles:** Admins can choose among all three Ann & Associates entities—each with its own woven cotton envelope color, silk inner liner pattern, gold trim detail, and official PNG wordmark:
  - **Ann & Associates Academy** (`?firm=academy`) — Imperial Red envelope (`logo-academy.png`)
  - **Ann & Associates Co., Ltd.** (`?firm=coltd`) — Deep Dark Green envelope (`logo-co-ltd.png`)
  - **Ann & Associates Law Firm** (`?firm=lawfirm`) — Fresh Slight Green envelope (`logo-law-firm.png`)
- **Smooth 3D Reveal & Surprise Confetti:** Tapping the gold wax seal unfolds the flap in 3D, glides the ivory card upward, bursts gold-leaf petals on an HTML5 `<canvas>`, and opens a full-screen bilingual New Year 2027 greeting poster with the selected firm letterhead.
- **Bilingual Khmer & English Link Generator:** Admins select the firm envelope style, enter the receiver's Khmer and/or English name, and optionally select `From` (`Ann & Associates Law Firm`, `Ann & Associates Academy`, or `Ann & Associates Co., Ltd.`) to generate a personalized link (`?firm=...&km=...&en=...&from=...`). Personalized receiver links automatically hide admin selectors.
- **Envelope Link Preview (`envelope-preview.jpg`):** Configured via Open Graph (`og:image`) so sharing the link on Telegram or Messenger previews a sealed luxury envelope.

## Files

- `index.html` — Complete self-contained application
- `logo-academy.png` — Ann & Associates Academy wordmark (red)
- `logo-co-ltd.png` — Ann & Associates Co., Ltd. wordmark (dark green)
- `logo-law-firm.png` — Ann & Associates Law Firm wordmark (slight green)
- `annlogo.png` — Legacy shield emblem asset
- `envelope-preview.jpg` — 1200×630 Open Graph luxury envelope thumbnail for Telegram/Messenger link previews
- `_headers` — Security headers (CSP, `X-Frame-Options`, `nosniff`) and asset caching

## Example Personalized Links

```text
https://ann-associates-envelop.yinsousdeyy.workers.dev/?firm=academy&km=លោក%20សុខ%20ចន្ទ្រា&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates%20Academy
https://ann-associates-envelop.yinsousdeyy.workers.dev/?firm=lawfirm&km=លោក%20សុខ%20ចន្ទ្រា&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates%20Law%20Firm
https://ann-associates-envelop.yinsousdeyy.workers.dev/?firm=coltd&km=លោក%20សុខ%20ចន្ទ្រា&en=Mr.%20Sok%20Chantrea&from=Ann%20%26%20Associates%20Co.%2C%20Ltd.
```
