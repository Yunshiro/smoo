# Design System: Vercel Geist Dark（黑曜微光网格）

> **Yunn Design Collection · `#13`**
> 当代顶级科技暗色黑白标杆 —— 深邃近黑画布、1px 半透微光白线与十字锚点、柔和防眩光 `#EDEDED` 文字与纯白反相按钮。

---

## 1. Visual Theme & Atmosphere

A sleek, polished-obsidian dark monochrome interface built for engineers, builders, and nocturnal focus. Rejecting both flat lifeless black voids and cheesy cyberpunk purple glows, depth is sculpted strictly through **a refined obsidian-to-charcoal elevation ladder, crisp `1px` translucent white architectural gridlines with `+` crosshair markers, eye-friendly soft-white typography (`#EDEDED`), and high-contrast inverted white primary CTAs**. Every screen radiates precision, speed, and quiet authority.

- **Density:** `5 / 10` — Precision Dark Balanced (clean 1px structural grid with generous negative void)
- **Variance:** `6 / 10` — Asymmetric Technical Grid (hairline-bordered bento cells, crisp telemetry blocks)
- **Motion:** `4 / 10` — Surgical Crisp (fast, damped transitions with subtle border luminance shifts)
- **Best Suited For:** Developer tools, AI infrastructure, cloud dashboards, dark-first SaaS flagships, technical portfolios, CLI/API platforms.

---

## 2. Color Palette & Roles

Calibrated dark monochrome neutrality—zero purple tinting, zero harsh `#FFFFFF` body text glare.

| Descriptive Name | Hex Code | Functional Role |
| :--- | :--- | :--- |
| **Obsidian Void** | `#0A0A0A` | Primary canvas background — deep matte obsidian (never pure `#000000`) |
| **Elevated Carbon** | `#111111` | Subtle recessed bands, secondary containers, terminal frames |
| **Surface Slate** | `#171717` | Interactive hover surfaces, pills, active dropdown rows |
| **Luminous Hairline** | `rgba(255, 255, 255, 0.11)` | Crisp `1px` grid rails, cell borders, horizontal dividers |
| **Active Rim** | `rgba(255, 255, 255, 0.24)` | Hovered button outlines, focused borders, `+` crosshair marks |
| **Dim Metadata** | `#666666` | Weak labels, timestamps, muted borders |
| **Neutral Ash** | `#888888` | Body descriptions, subheadings, secondary prose |
| **Soft Gallery White** | `#EDEDED` | Primary headlines, inverted primary CTA fills, crisp active icons |
| **Status Micro-Blue** | `#3291FF` | Strictly `< 1%` tiny status indicator dot (live/deployed signal only) |

**Calibration Rules:**
- **Never paint full-width neon purple or cyan hero gradients.** The dark canvas itself plus crisp `1px` white hairlines carry the entire visual weight.
- Primary CTAs invert cleanly to **solid `#EDEDED` with `#0A0A0A` ink**—instant focal clarity with zero visual noise.

---

## 3. Typography Rules

- **Display / Headlines:** `Geist` paired with `Noto Sans SC` (Weights `600`–`700`). Tight negative letter-spacing (`-0.04em`), crisp line-height `1.07`, scaled via `clamp(2.25rem, 5.5vw, 4rem)`. Rendered in `#EDEDED` to eliminate harsh pure-white halation in dark rooms.
- **Body Copy:** `Geist` paired with `Noto Sans SC` (`15px`–`16px`, leading `1.7`, max `64ch`, rendered in `#888888` for comfortable long-duration dark reading).
- **Code / CLI / Telemetry:** `Geist Mono` (`12px`–`13px`, tabular numerals `font-variant-numeric: tabular-nums`).
- **Banned Fonts:** `Inter`, ornamental serifs, soft comic rounded fonts.

---

## 4. Hero & Composition Architecture

- **Void Grid-Rail Hero:** Frame the main layout (`max-width: 1120px`) inside vertical `1px solid rgba(255,255,255,0.11)` lines marked by crisp `11px` translucent white `+` crosshairs at horizontal seams.
- **Inverted Focal Hierarchy:** Lead with a minimal dark status pill (`#111111`, `1px` hairline), oversized tight-tracked `#EDEDED` headline, calm `#888888` value proposition, and one dominant inverted `#EDEDED` primary button beside an optional dark hairline secondary button.

---

## 5. Component Stylings

- **Geometry Standard:** Sharp modern radii (`6px` controls, `8px` buttons/inputs, `12px` code/app frames).
- **Buttons:**
  - *Primary:* Solid `#EDEDED` fill, `#0A0A0A` medium text, `8px` radius, `44px` height. Hover eases to `#CCCCCC`; active shifts `translateY(1px)`.
  - *Secondary:* `#0F0F0F` fill, `1px solid rgba(255,255,255,0.14)`, `#EDEDED` text. Hover brightens fill to `#1A1A1A` and border to `rgba(255,255,255,0.28)`.
- **Cards & Panels:** `#0F0F0F` or `#111111` cells divided by `1px solid rgba(255,255,255,0.11)` with a barely-there top inner highlight (`inset 0 1px 0 rgba(255,255,255,0.06)`). Never use cloudy drop shadows on dark backgrounds.
- **Inputs & Command Palettes:** `#0A0A0A` well, `1px solid rgba(255,255,255,0.14)`, `6px` radius, clear label above. Focus highlights border cleanly to `#EDEDED`.
- **Loaders:** Matte `#1A1A1A` skeletal bars with subtle `rgba(255,255,255,0.06)` sweep.

---

## 6. Layout & Responsive Principles

- **Border-Collapsed Hairline Grid:** CSS Grid (`1120px`–`1280px` max-width) featuring asymmetric `1.15fr / 0.85fr` or `5 / 7` structural compartments sharing `1px` luminous seams. Ban generic 3-equal glowing feature cards.
- **Mobile Collapse (`< 768px`):** Stack cleanly into single column, enforce `44px` tap targets, `min-h-[100dvh]`, zero horizontal overflow.

---

## 7. Motion & Interaction Philosophy

- **Crisp Surgical Motion:** Taut spring (`stiffness: 240, damping: 28`, `150ms`–`220ms`).
- **Luminance Micro-States:** Hovering a row or control gently raises surface luminance (`#0F0F0F -> #1A1A1A`) and border opacity (`0.11 -> 0.24`) without flashy glow halos.
- **Performance:** Exclusively GPU `transform` and `opacity`.

---

## 8. Anti-Patterns (Strictly Banned)

- **NEVER** add purple/blue/cyan neon outer glows (`box-shadow: 0 0 30px rgba(99,102,241,0.5)`).
- **NEVER** use pure `#000000` background paired with glaring `#FFFFFF` long-form text.
- **NEVER** use blurred rainbow mesh backgrounds behind dark cards.
- **NEVER** use `Inter`, emojis, serif display titles, or hyped AI buzzwords.

---

## 9. Ready-to-Use Tokens (CSS Variables)

```css
:root {
  --bg-void: #0A0A0A;
  --bg-subtle: #111111;
  --bg-surface: #0F0F0F;
  --bg-hover: #1A1A1A;
  --ink-primary: #EDEDED;
  --ink-secondary: #888888;
  --ink-muted: #666666;
  --border-hairline: rgba(255, 255, 255, 0.11);
  --border-strong: rgba(255, 255, 255, 0.24);
  --btn-bg: #EDEDED;
  --btn-ink: #0A0A0A;
  --accent-dot: #3291FF;

  --font-display: 'Geist', 'Noto Sans SC', sans-serif;
  --font-body: 'Geist', 'Noto Sans SC', sans-serif;
  --font-mono: 'Geist Mono', monospace;

  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --shadow-rim: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
```
