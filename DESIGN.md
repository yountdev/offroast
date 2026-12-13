---
name: Off Roast
description: Personal specialty coffee bag ledger — printed roaster card clarity with restrained, tactile utility.
colors:
  roasted-terracotta: "#9a4a1f"
  roasted-terracotta-dark: "#e08a55"
  danger-crimson: "#b3261e"
  paper-white: "#ffffff"
  warm-parchment-stone: "#f2f1ee"
  espresso-ink: "#14120f"
  muted-roast: "#56514a"
  hairline-stone: "#dedcd7"
  roast-charcoal-bg: "#121110"
  roast-charcoal-surface: "#181715"
  roast-charcoal-sunken: "#23211e"
  parchment-ink-dark: "#f1eee9"
  muted-stone-dark: "#b6b0a6"
  hairline-dark: "#34312c"
  mark-sealed: "#2f6db5"
  mark-open: "#47a36b"
  mark-frozen: "#9b6fd6"
  mark-empty: "#8c8279"
typography:
  page-title:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "clamp(1.7rem, 5vw, 2.3rem)"
    fontWeight: 700
    lineHeight: 1.15
  section-heading:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.25
  card-title:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "1.15rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  ui:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "0.9rem"
    fontWeight: 400
    lineHeight: 1.4
  label:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "0.82rem"
    fontWeight: 400
    lineHeight: 1.5
  tab-label:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "0.72rem"
    fontWeight: 400
    lineHeight: 1.2
rounded:
  chip: "4px"
  control: "6px"
  pill: "9999px"
spacing:
  xs: "0.3rem"
  sm: "0.5rem"
  md: "0.85rem"
  lg: "1.25rem"
  xl: "1.75rem"
components:
  button-primary:
    backgroundColor: "{colors.roasted-terracotta}"
    textColor: "{colors.paper-white}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 1.1rem"
    height: "2.75rem"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.espresso-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 1.1rem"
    height: "2.75rem"
  button-danger:
    backgroundColor: "transparent"
    textColor: "{colors.danger-crimson}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 1.1rem"
    height: "2.75rem"
  button-small:
    backgroundColor: "{colors.roasted-terracotta}"
    textColor: "{colors.paper-white}"
    typography: "{typography.ui}"
    rounded: "{rounded.control}"
    padding: "0 0.75rem"
    height: "2.1rem"
  field-input:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.espresso-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 0.85rem"
    height: "2.75rem"
  card:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.espresso-ink}"
    rounded: "{rounded.control}"
    padding: "1.75rem"
  bag-card:
    backgroundColor: "{colors.paper-white}"
    textColor: "{colors.espresso-ink}"
    rounded: "{rounded.control}"
    padding: "1rem 1.1rem"
  chip-plain:
    backgroundColor: "transparent"
    textColor: "{colors.muted-roast}"
    typography: "{typography.label}"
    rounded: "{rounded.chip}"
    padding: "0.1rem 0.5rem"
---

# Design System: Off Roast

## Overview

**Creative North Star: "The Roaster's Index Card"**

Off Roast is designed like the printed tasting card tucked inside a specialty coffee bag: quiet, tactile, and matter-of-fact. Every screen strips away chrome so the coffee itself—what is on hand, how many days each bag has rested, and what flavor notes are waiting—leads the eye immediately. Desktop and mobile are equal priorities: wide screens open into crisp tabular views, while narrow screens present stacked cards without losing clarity or personality.

The visual language deliberately avoids café kitsch (steaming mugs, latte-art ornament, rustic wood textures), heavy dashboard chrome, and decorative gradients. Warm neutral surfaces, crisp hairline rules, and a single neo-grotesque typeface establish a calm, ink-on-paper rhythm where color only appears when it carries meaning.

**Key Characteristics:**
- Tactile and restrained controls with generous 44px touch targets on coarse pointers.
- Flat-by-default surfaces separated by warm 1px hairline borders rather than drop shadows.
- Color strictly reserved for bag state, tasting-note flavor families, primary actions, and destructive warnings.
- Seamless light and dark appearance that follows the device's system preference.

## Colors

The palette is built on warm, ink-and-stone neutrals with a single roasted terracotta accent and semantic tint families reserved for bag states and tasting notes.

### Primary
- **Roasted Terracotta** (`roasted-terracotta` in light mode, `roasted-terracotta-dark` in dark mode): Used for primary call-to-action buttons, the mobile Add Bag floating button, text links, and keyboard focus rings. Hover states darken toward ink via an 86% color-mix rather than introducing a separate brand swatch.
- **Danger Crimson** (`danger-crimson`): Reserved for destructive actions (delete confirmations) and inline error notes.

### Neutral
- **Paper White** (`paper-white` light) / **Roast Charcoal** (`roast-charcoal-bg`, `roast-charcoal-surface` dark): Primary page canvas and card surfaces.
- **Warm Parchment Stone** (`warm-parchment-stone` light) / **Roast Charcoal Sunken** (`roast-charcoal-sunken` dark): Subtle hover fills for quiet buttons and menu items, plus recessed areas.
- **Espresso Ink** (`espresso-ink` light) / **Parchment Ink Dark** (`parchment-ink-dark` dark): Primary headings, bag names, rest-day numerals, and active navigation states.
- **Muted Roast** (`muted-roast` light) / **Muted Stone Dark** (`muted-stone-dark` dark): Secondary metadata (roaster, origin, roast dates, table headers, inactive navigation labels).
- **Hairline Stone** (`hairline-stone` light) / **Hairline Dark** (`hairline-dark` dark): All 1px structural borders, table dividers, form field outlines, and plain chip outlines.

### Semantic State & Tasting Tones
- **State Marks** (`mark-sealed`, `mark-open`, `mark-frozen`, `mark-empty`): Map directly to the four bag states—Sealed (blue), Open (green), Frozen (purple), Empty (warm gray)—and drive soft pastel/deep-tint chip fills and 35%-mixed board column backgrounds.
- **Flavor Family Tones**: Ten paired foreground/background/bar tone utilities (`blue`, `olive`, `purple`, `green`, `gray`, `red`, `pink`, `yellow`, `orange`, `brown`) calibrated for legibility (`≥ 5.4:1` light, `≥ 7.1:1` dark) in both light and dark modes, with `--tone-fg`/`--tone-bg` for chips and `--tone-bar` for chart bars and spectrum legends. Tea maps to `olive` so Sealed keeps `blue` exclusively.

### Named Rules
**The Signal-Only Color Rule.** Bag state and tasting notes are the only colored parts of the content interface; chrome, metadata, processing, and varietal tags stay neutral ink and stone.

**The Warm Neutral Rule.** Never use cool blue-gray or pure `#000000` neutrals; every gray, border, and dark-mode surface carries warm stone or roasted-charcoal undertones.

## Typography

**Display Font:** Schibsted Grotesk Variable (with `system-ui, sans-serif` fallback)
**Body Font:** Schibsted Grotesk Variable (with `system-ui, sans-serif` fallback)
**Label/UI Font:** Schibsted Grotesk Variable (with `system-ui, sans-serif` fallback)

**Character:** A single variable neo-grotesque carries the entire application with crisp legibility at small mobile sizes and confident weight contrast between headings, bag names, and secondary metadata.

### Hierarchy
- **Page Title** (700 bold, `clamp(1.7rem, 5vw, 2.3rem)`, line-height 1.15): Screen headers inside `.page-head`.
- **Section Heading / Wordmark** (700 bold, `1.25rem`, line-height 1.25): Top-left brand wordmark and major subheadings.
- **Card Title** (600 semibold, `1.15rem`, line-height 1.3): Bag names on mobile cards and rest-day primary numerals (`1.15rem` bold).
- **Body** (400 regular, `1rem`, line-height 1.5): Default reading text, form inputs, and desktop table bag names (600 semibold).
- **UI / Table** (400 regular, `0.9rem`, line-height 1.4): Stats line, table cells, secondary card metadata (`0.88rem`–`0.92rem`), and stacked form labels.
- **Label / Chip** (400 regular, `0.82rem`, line-height 1.5): State chips, processing/varietal tags, and colored tasting-note chips.
- **Tab Label** (400 regular / 600 active, `0.72rem`, line-height 1.2): Mobile bottom navigation bar labels.

### Named Rules
**The Tabular Rest Rule.** Numeric counts that compare across rows or columns—rest days and board column counts—always set `font-variant-numeric: tabular-nums` so digits align cleanly.

## Layout

Off Roast treats desktop and mobile as equal priorities and pivots once at the `wide` breakpoint (`64rem` / 1024px):

- **Container:** Centered `max-width: 76rem` with `1.25rem` (`px-5`) horizontal gutters.
- **Mobile (`< 64rem`):** Fixed bottom tab bar (`min-height: 3.5rem` plus `env(safe-area-inset-bottom)`) with five slots and a centered circular Add Bag action; main content reserves bottom clearance (`6rem + safe-area-inset-bottom`). Bag lists render as vertical stacks of cards (`0.75rem` gap).
- **Desktop (`>= 64rem`):** Horizontal top navigation bar (`min-height: 3.5rem`) with active underline indicator, Settings link, and compact Add Bag button; bottom tab bar hides. Bag lists switch from cards to full-width bordered tables with sticky headers.
- **Board Grid:** Responsive auto-fit columns (`repeat(auto-fit, minmax(min(16rem, 100%), 1fr))`) with `1rem` gaps and `items-start` alignment so columns grow independently.
- **Stats Strip:** Single-line runway and grams-on-hand summary anchored directly below the header on every screen.

## Elevation & Depth

Surfaces are flat by default and rely on crisp 1px `hairline-stone` (or `hairline-dark`) borders for containment and separation. Drop shadows do not appear on cards, tables, or buttons at rest.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 8px 24px rgb(0 0 0 / 0.14)`): Reserved strictly for transient floating overlays—action popovers (`.bag-menu`), the mobile More menu (`.more-menu`), and toast notifications (`.toast`).

### Named Rules
**The Flat-By-Default Rule.** Resting surfaces never cast shadows; `--shadow-float` appears only on floating overlays that sit above the page flow.

## Shapes

Off Roast uses crisp, modest corner radii with no pill-shaped buttons or exaggerated rounding:

- **Controls, Cards, Tables & Menus:** Gently curved corners (`6px` / `rounded-md`) paired with 1px solid hairline borders.
- **Chips & Menu Items:** Tighter corners (`4px` / `rounded`) so dense tag clusters read like neatly cut labels.
- **Mobile Add Button:** Circular (`9999px`) inside the center slot of the mobile bottom tab bar—the sole circular action in the interface.
- **Active Navigation Indicators:** Flat 2px bottom border on desktop top links and a 3px rounded-bottom top pip (`2rem` wide) on mobile bottom tabs.

## Components

Components feel tactile and restrained: generous touch targets, crisp borders, minimal motion, and color-coded chips that carry all visual energy.

### Buttons
- **Shape:** Gently curved edges (`6px` radius) with `min-height: 2.75rem` (44px) for comfortable phone tapping.
- **Primary:** Solid `roasted-terracotta` background with `paper-white` semibold text and `0 1.1rem` horizontal padding.
- **Hover / Focus:** Primary darkens by mixing 86% accent with 14% ink; active press shifts `translateY(1px)` (disabled under `prefers-reduced-motion`). Keyboard focus uses a crisp 2px `roasted-terracotta` outline offset by 2px.
- **Quiet / Danger:** Transparent background with 1px `hairline-stone` border, `espresso-ink` (quiet) or `danger-crimson` (danger) text, filling with `warm-parchment-stone` on hover.
- **Small:** Compact `2.1rem` height (`0.88rem` text, `0 0.75rem` padding) on fine pointers, automatically expanding back to `2.75rem` on coarse touch pointers.

### Chips
- **Style:** Compact inline labels (`4px` radius, `0.1rem 0.5rem` padding, `0.82rem` text) arranged in wrapping clusters (`0.3rem` gap).
- **Plain Variant:** Transparent background, 1px `hairline-stone` border, `muted-roast` text—used for processing methods, varietals, and unassigned tasting notes.
- **Toned Variant:** Borderless soft-tinted background (`--tone-bg`) with high-contrast matched text (`--tone-fg`)—used exclusively for bag states and tasting-note flavor families.

### Cards / Containers
- **Corner Style:** Gently curved (`6px` radius).
- **Background:** `paper-white` (light) / `roast-charcoal-surface` (dark).
- **Shadow Strategy:** Flat at rest (see Elevation & Depth).
- **Border:** 1px solid `hairline-stone` / `hairline-dark`.
- **Internal Padding:** `1.75rem` on standalone form/auth cards (`.card`), `1rem 1.1rem` on mobile bag cards, and `0.75rem 0.85rem` on compact board cards.

### Inputs / Fields
- **Style:** Full-width `2.75rem` height, `6px` radius, 1px `hairline-stone` border, `paper-white` background, `0 0.85rem` padding. Custom `select` fields draw a minimalist two-stroke CSS chevron in `muted-roast`.
- **Hover / Focus:** Border shifts to `muted-roast` on hover; focus uses the same 2px offset `roasted-terracotta` outline as buttons.

### Navigation
- **Desktop:** Sticky-clean header with 1px bottom hairline, bold wordmark on the left, horizontal text links with 2px `espresso-ink` active underline, and Settings + compact Add Bag button on the right.
- **Mobile:** Translucent (`95%` surface with backdrop blur) fixed bottom tab bar with five equal columns, a 3px `espresso-ink` top active indicator, centered circular terracotta Add Bag button, and a floating More popover menu.

### Signature Components
- **Bag Card & Rest Days Counter:** Mobile bag cards pair a top row of `StateChip` (left) and `RestDays` (right—bold `1.15rem` tabular numeral + muted `days` label), followed by the semibold bag name, muted `Roaster / Origin` line, stacked plain/colored tag chips, and a footer row with roast date and Freeze/Thaw or action menu.
- **Board Column:** Tinted section container (`35%` state tone mixed with page background) bounded by a 1px hairline border, topped with a state chip and right-aligned tabular bag count; the Empty column collapses inside a native `<details>` disclosure.

## Do's and Don'ts

### Do:
- **Do** keep `min-height: 2.75rem` (44px) on all interactive controls on coarse touch pointers, including compact `.btn-small` and `.field-small` variants.
- **Do** reserve color strictly for bag state indicators, tasting-note flavor chips, primary actions, links, focus outlines, and destructive errors.
- **Do** use `tabular-nums` for rest-day counts, bag totals, and numeric table columns.
- **Do** preserve full light and dark parity via system `prefers-color-scheme` tokens whenever adding a new surface or tone.

### Don't:
- **Don't** add drop shadows to cards, tables, or resting buttons; `--shadow-float` is only for popovers, menus, and toasts.
- **Don't** introduce café kitsch (steaming mugs, latte-art motifs, wood textures) or decorative gradients.
- **Don't** colorize processing, varietal, roaster, or origin tags—those stay neutral plain chips or muted text.
- **Don't** add a second display font or arbitrary cool-gray hex values outside the warm stone/charcoal token scale.
- **Don't** use middots (`·`) as UI separators—use commas, slashes (`/`), or spacing instead.
