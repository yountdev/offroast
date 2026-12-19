---
name: Off Roast
formerly: Parchment
domain: offroast.app
description: Brand spec for Off Roast, a specialty coffee bag tracker that counts days off roast. Read this before changing any brand, copy or visual code.
colors:
  light:
    bg: "#ffffff"
    surface: "#ffffff"
    sunken: "#f2f1ee"
    ink: "#14120f"
    muted: "#56514a"
    line: "#dedcd7"
    accent: "#9a4a1f"
    danger: "#b3261e"
    peak-tint: "#f6e6da"
    mark-sealed: "#2f6db5"
    mark-open: "#47a36b"
    mark-frozen: "#9b6fd6"
    mark-empty: "#8c8279"
  dark:
    bg: "#121110"
    surface: "#181715"
    sunken: "#23211e"
    ink: "#f1eee9"
    muted: "#b6b0a6"
    line: "#34312c"
    accent: "#e08a55"
    danger: "#f08078"
    peak-tint: "#33241a"
    mark-sealed: "#5f9ce2"
    mark-open: "#4fb07a"
    mark-frozen: "#9d7bdc"
    mark-empty: "#8a8077"
  logo:
    bean-ink: "#14120f"
    bean-roast: "#9a4a1f"
    bean-cream: "#f5efe4"
    bean-roast-on-dark: "#e08a55"
    icon-bean-roast: "#c96b38"
    icon-bg-top: "#221e1a"
    icon-bg-bottom: "#14120f"
    terracotta-ground: "#c96b38"
typography:
  family: '"Schibsted Grotesk Variable", system-ui, sans-serif'
  wordmark: { weight: 900, case: lowercase, tracking: "-0.06em" }
  display: { weight: 800, size: "32–52px", lineHeight: 1.05, tracking: "-0.02em" }
  title: { weight: 700, size: "24px" }
  body: { weight: 400, size: "16px", lineHeight: 1.5 }
  label: { weight: 400, size: "13px" }
rounded: { chip: "4px", control: "6px", icon: "22% of icon size" }
rest-window-default: { start: 18, end: 42, scale-max: 56 }
---

# Off Roast brand spec

Off Roast is the new name for the app previously called Parchment. The product, data model and design system carry over. This file replaces the brand parts of `DESIGN.md` and `PRODUCT.md`. Everything not covered here (layout, components, elevation, flavour tones) stays as written in `DESIGN.md`.

`brand-guide.html` is the visual version of this file. Open it in a browser to see every logo, colour and mockup.

## The name

"Days off roast" is how light-roast enthusiasts talk about rest ("this Kenya is 21 days off roast and finally opening up"). The app is built around that one number, so the name is the number.

| Write | Not |
|---|---|
| Off Roast | OffRoast, Off-Roast, OFF ROAST, Offroast |
| 21 days off roast | 21 days old, aged 21 days |
| 21d | 21 d, D21, day #21 |
| Peak in 3 days | Almost ready! |

- In running text, UI copy, page titles and metadata: **Off Roast** (two words, title case).
- The wordmark itself is set lowercase: **off roast**. Never type the lowercase form as plain text to stand in for the logo.
- Domain: `offroast.app`.

## Voice

An enthusiast talking to an enthusiast. Exact, unfussy, a little dry.

- **Precise:** days, grams and dates, always with units. "180g left, about 6 brews."
- **Insider:** use the field's words (rest, degassing, opening up, frozen) without explaining them.
- **Calm:** no exclamation marks, streaks, confetti or celebrations. A bag reaching its window is news, not a party.
- **Short:** sentence-case labels, one line where possible. "Freeze", not "Move to freezer".

## Logo

The wordmark is lowercase **off roast** in Schibsted Grotesk 900 with -0.06em tracking. A two-tone coffee bean takes the place of the **o** in "off": ink on the left half, roast on the right, split by a curved cleft. The two f's are ordinary separate letters (no ligature).

### Files (`logo/`)

All wordmark SVGs have the lettering converted to outlines, so they render without the font installed.

| File | Use |
|---|---|
| `wordmark.svg` | Primary. Ink letters, ink and terracotta bean. Light grounds. |
| `wordmark-reversed.svg` | Cream letters, cream and light-terracotta bean. Dark grounds (espresso `#14120f`). |
| `wordmark-on-terracotta.svg` | Ink letters, cream and ink bean. Terracotta ground `#c96b38`. |
| `wordmark-mono-ink.svg` | Single colour ink. Print, embossing, single-colour use. |
| `wordmark-mono-white.svg` | Single colour white. Photos and dark single-colour use. |
| `wordmark-stacked.svg` | "off" over "roast". Square spaces. |
| `app-icon.svg` | 512×512. Cream and terracotta bean on an espresso gradient. Apply platform corner masks; don't bake in rounding. |
| `favicon.svg` | Solid terracotta bean. Use for anything under 20px. |

### Bean geometry (for rebuilding in code)

In a 24×24 box:

- Ellipse `cx=12 cy=12 rx=8.3 ry=9.6`, rotated -16° around the centre.
- Left half clip: `M0 0 H12 C9 7.5 15 16.5 12 24 H0 Z`. Right half clip: `M12 0 H24 V24 H12 C15 16.5 9 7.5 12 0 Z`.
- Cleft: a mask stroke `M12 3 C9.3 8.4 14.7 15.6 12 21`, width 1.7, round caps.

When the wordmark is set live in HTML (for example in the app header), size the bean at 0.7em, push it down 0.07em from the baseline, and use margins of -0.04em on the left and -0.085em on the right so it sits as close to the first f as a real o would.

### Usage rules

- Clear space: one bean height on every side.
- Minimum size: wordmark 72px wide on screen, 20mm in print. Below that, use the icon or favicon alone.
- Below 20px the bean is solid terracotta. The split doesn't hold up at favicon size.
- Don't capitalise the wordmark, add a ligature, move the bean into the o of "roast", recolour the bean halves outside the listed colourways, outline it, add effects, or set it inside a box.

### Retiring Parchment marks

`src/components/BrandMark.astro` (the 24px split bean, rotated -22°, `rx=6.6 ry=8.6`) and `public/icon*.png`/`icon.svg` are the old Parchment marks. Replace them with the files above. The new bean is rounder (`rx=8.3 ry=9.6`, -16°) so it reads as a letter.

## Colour

Unchanged from Parchment. Warm neutrals, one terracotta accent, and signal colours only for bag state and tasting notes. Light and dark values are in the frontmatter and in `src/styles/global.css`.

- **Signal-only rule:** bag state and tasting notes are the only coloured parts of the content UI. Roaster, origin, process and varietal stay neutral.
- **Warm neutral rule:** no cool greys and no pure black. Every neutral leans warm.
- **Peak tint** (`peak-tint`) is new: a light terracotta wash used only to shade the rest window on charts and bars.

## Typography

One family, Schibsted Grotesk. Weight does the work a second typeface would.

- Wordmark: 900, lowercase, -0.06em.
- Display / big day count: 800–900, tight tracking, `tabular-nums`.
- Title: 700. Body: 400 at 16px. Labels: 400 at 13px, sentence case.
- Day counts and any numbers compared across rows always use `font-variant-numeric: tabular-nums`.

### Landing page

The marketing page (`src/components/landing/Landing.astro`) is deliberately softer than the app, so it reads as an invitation, not a tool:

- Canvas: warm paper `#f9f8f4` in light mode (the app's `bg` in dark mode), with the sample queue band on `surface` white.
- Headlines: weight 500, tracking -0.03em (h1) and -0.025em (h2). The heavy 800 to 900 display weight stays for day counts and the wordmark.
- Everything else (accent, chips, hairlines, rest window) uses the app tokens unchanged.

## Signature graphic: the rest window

A horizontal scale from day 0 to day 56 off roast, with the rest window (default days 18–42) shaded in `peak-tint` and labelled zones: Degassing (0–7), Opening up (7–18), Rest window (18–42), Fading (42+). A bag is a dot on the scale, coloured by its state; frozen bags use `mark-frozen` and their count pauses.

In the product this appears as:
- a 5px **rest bar** on each bag card: track in `sunken`, window in accent at 30%, dot in accent (or frozen purple);
- a 10px rest bar on the bag detail screen, with `0`, `Window 18–42` and `56` labels below;
- the launch screen: reversed wordmark with a rest bar underneath, about 70% filled.

## Words we own

| Term | Meaning |
|---|---|
| Days off roast | Days since the roast date, minus days frozen. Shown as "21d" in tight spaces. |
| Rest window | The days a bag tastes best. Default 18–42, settable per bag. |
| Opening up | The stretch just before the window, when a bag starts showing its notes. |
| Runway | How long the coffee on hand lasts at the weekly amount. |

## Proposed product changes from the rebrand

These appear in the brand mockups but don't exist in the app yet. Treat them as proposals, not requirements, until the owner confirms them.

1. A per-bag rest window (start and end day), defaulting to 18–42.
2. A rest bar on bag cards and the bag detail screen, as described above.
3. Status copy based on the window: "Opens in 9 days", "In its window", "4 days left in window", "Paused at 14d" for frozen bags.
4. A large day-count display ("23 days off roast") on the bag detail screen.
5. Grouping the bag list into "Ready to brew" (in the window) and "Resting".

## Don't

- No café kitsch: no steaming mugs, latte art, scattered decorative beans or wood textures.
- No shadows on resting surfaces. Hairline borders separate things; shadows are only for menus and toasts.
- No colour for its own sake.
- No dark-roast cues (oily brown beans, fire, flames). Off Roast is for light-roast people.
- No second display typeface.

## Rename checklist

Places that say "Parchment" and need updating: `README.md`, `PRODUCT.md`, `DESIGN.md` (name and the north-star line), `public/manifest.webmanifest` (name, short_name), page `<title>`s and meta, `BrandMark.astro`, the Parchment Rewind feature name ("Off Roast Rewind" or similar, owner to decide), email sender name and templates, `wrangler.jsonc` worker name if it includes the brand, and the `APP_DOMAIN` secret (to `offroast.app`).
