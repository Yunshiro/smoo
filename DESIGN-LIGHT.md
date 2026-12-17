# Design System: Vercel Geist Light（精密黑白网格）

> **Yunn Design Collection · `#11`**
> 汲取现代硅谷极客与瑞士网格的巅峰黑白美学 —— 纯净白底、6 级精密中性灰阶、1px 十字交叉结构线与负字距无衬线排印。

---

## 1. Visual Theme & Atmosphere

An obsessively crisp, razor-edged monochrome daylight interface engineered for maximum clarity and contemporary technical authority. Rather than relying on color palettes or warm paper nostalgia, visual sophistication emerges from **a calibrated 6-step neutral grayscale, visible `1px` architectural gridlines accented with subtle `+` crosshair intersections, ultra-tight negative-tracked sans-serif display typography, and stark solid-ink CTAs**. Every screen feels fast, surgical, and undeniably modern.

- **Density:** `5 / 10` — Precision Spacious (structured 1px grid compartments with generous interior breathing room)
- **Variance:** `6 / 10` — Asymmetric Grid Modular (precision hairline splits, bento specs, zero generic floating card clutter)
- **Motion:** `4 / 10` — Snappy Precision (instantaneous hover states, taut spring micro-transitions)
- **Best Suited For:** Developer platforms, AI tools, cloud infrastructure, SaaS marketing sites, minimalist technical portfolios, documentation portals.

---

## 2. Color Palette & Roles

99% calibrated neutral grayscale. Chromatic color is strictly limited to `< 1%` surface area (tiny `6px` semantic status dots only).

| Descriptive Name | Hex Code | Functional Role |
| :--- | :--- | :--- |
| **Pure Daylight Canvas** | `#FFFFFF` | Primary page background — crisp luminous clarity |
| **Ghost Neutral** | `#FAFAFA` | Subtle recessed bands, secondary wells, inactive pill backgrounds |
| **Hover Mist** | `#F5F5F5` | Interactive list row hover, subtle code chip surface |
| **Razor Hairline** | `#EAEAEA` | Structural `1px` grid dividers, container perimeters, table borders |
| **Border Active** | `#D4D4D4` | Focused or hovered secondary button borders, crosshair `+` markers |
| **Muted Metadata** | `#8F8F8F` | Captions, timestamps, keyboard shortcut hints, weak secondary labels |
| **Slate Body Ink** | `#666666` | Long-form body prose, subtitles, explanatory descriptions |
| **Carbon Ink** | `#171717` | Primary headlines, solid primary CTA fills, high-contrast icons (never pure `#000000`) |
| **Signal Dot Blue** | `#0070F3` | Strictly `< 1%` semantic micro-dot (live deployment/active indicator only) |

**Calibration Rules:**
- **Zero warm/cool drift:** Every neutral step stays dead-center achromatic so white surfaces and grey borders look razor-clean side by side.
- Primary CTAs are **always solid `#171717` with `#FFFFFF` text**—never turn the primary action button bright blue or purple.

---

## 3. Typography Rules

- **Display / Headlines:** `Geist` paired with `Noto Sans SC` (Weights `600`–`700`). Signature **tight negative tracking (`-0.04em`)** and compressed line-height (`1.06`–`1.12`) across `clamp(2.25rem, 5.5vw, 4rem)`. This tight geometric tension is the hallmark of modern monochrome tech luxury.
- **Body Copy:** `Geist` paired with `Noto Sans SC` (`15px`–`16px`, relaxed leading `1.68`–`1.75`, max reading width `64ch`, rendered in `#666666` so headings pop effortlessly).
- **Technical / Code / Badges:** `Geist Mono` (`11.5px`–`13px`, tabular numerals `font-variant-numeric: tabular-nums`, keyboard hints like `⌘ K`).
- **Banned Fonts:** `Inter`, decorative or traditional serifs, rounded playful display fonts.

---

## 4. Hero & Composition Architecture

- **Hairline Grid-Framed Hero:** Enclose the main content column (`max-width: 1120px`) inside continuous vertical `1px solid #EAEAEA` rails with crisp `11px` `+` crosshairs at horizontal section intersections.
- **Left-Aligned Confident Hierarchy:** Stack a subtle monochrome status pill (`#FAFAFA` fill, `1px solid #EAEAEA`, `6px` status dot), an oversized tight-tracked headline in `#171717`, a calm two-line subtitle in `#666666`, and a primary solid `#171717` CTA paired with at most one secondary `#FFFFFF` hairline-bordered button.
- **No Overlapping Clutter:** Every section sits cleanly inside its own `1px`-bounded structural zone.

---

## 5. Component Stylings

- **Geometry Standard:** Crisp restrained corners (`6px` small controls, `8px` buttons/inputs, `12px` product frames). Never zero-radius brutalist blocks or bulky `24px` bubble cards.
- **Buttons:**
  - *Primary:* Solid `#171717` fill, `#FFFFFF` medium text (`500`), `8px` radius, `44px` height. Hover lightens cleanly to `#383838`; active shifts `translateY(1px)`.
  - *Secondary:* `#FFFFFF` fill, `1px solid #EAEAEA`, `#171717` text, whisper shadow (`0 1px 2px rgba(0,0,0,0.03)`). Hover tints to `#F5F5F5` with `#D4D4D4` border.
- **Cards & Sections:** Prefer **shared-border `1px` grid cells** over floating shadow boxes. When an embedded product mockup is needed, use `#FAFAFA` outer chrome with `#FFFFFF` rows, `1px solid #EAEAEA`, and minimal `0 1px 2px rgba(0,0,0,0.03)` elevation.
- **Inputs & Command Bars:** `#FFFFFF` fill, `1px solid #EAEAEA`, `6px` radius, label above. Focus highlights border to `#171717` with a crisp `2px` neutral halo (`rgba(23,23,23,0.08)`).
- **Loaders:** Subtle `#F5F5F5` skeletal shimmers matching exact text/row widths—never rainbow or bright blue spinners.

---

## 6. Layout & Responsive Principles

- **Border-Collapsed Structural Grid:** Native CSS Grid (`1120px`–`1280px` max-width) with asymmetric `1.15fr / 0.85fr` or `7 / 5` splits divided by `1px solid #EAEAEA`. Ban generic 3-equal-card floating shadow grids.
- **Viewport Safety:** Always `min-h-[100dvh]`, never `h-screen`.
- **Mobile Collapse (`< 768px`):** Collapse cleanly to single column, keep outer rail borders subtle or flush, maintain `44px` tap targets, zero horizontal overflow.

---

## 7. Motion & Interaction Philosophy

- **Crisp Instrument Physics:** Fast, zero-bounce spring (`stiffness: 240, damping: 28`, `150ms`–`220ms`).
- **Micro-Feedback:** Subtle background hover transitions (`#FFFFFF -> #F5F5F5`), clean `1px` tactile button press, staggered waterfall list entry (`40ms` cascade).
- **Performance:** Exclusively `transform` and `opacity`.

---

## 8. Anti-Patterns (Strictly Banned)

- **NEVER** inject large colorful hero gradients, purple AI glows, or noisy 3D glass blobs.
- **NEVER** use heavy drop shadows (`0 20px 50px rgba(0,0,0,0.15)`)—rely on `1px` hairlines and tonal contrast instead.
- **NEVER** use loose positive letter-spacing on large display headlines—keep display tracking tight (`-0.03em` to `-0.045em`).
- **NEVER** use `Inter`, pure `#000000`, emojis, serif headings, or generic SaaS buzzwords.

---

## 9. Ready-to-Use Tokens (CSS Variables)

```css
:root {
  --bg-canvas: #FFFFFF;
  --bg-subtle: #FAFAFA;
  --bg-hover: #F5F5F5;
  --ink-primary: #171717;
  --ink-secondary: #666666;
  --ink-muted: #8F8F8F;
  --border-hairline: #EAEAEA;
  --border-strong: #D4D4D4;
  --btn-bg: #171717;
  --btn-ink: #FFFFFF;
  --accent-dot: #0070F3;

  --font-display: 'Geist', 'Noto Sans SC', sans-serif;
  --font-body: 'Geist', 'Noto Sans SC', sans-serif;
  --font-mono: 'Geist Mono', monospace;

  --radius-sm: 6px;
  --radius-md: 8px;
  --radius-lg: 12px;
  --shadow-whisper: 0 1px 2px rgba(0, 0, 0, 0.03);
}
```
