---
name: Off Roast
description: Personal specialty coffee bag ledger with the clarity of a printed roaster card.
colors:
  roasted-terracotta: "#9a4a1f"
  roasted-terracotta-dark: "#e08a55"
  danger-crimson: "#b3261e"
  highlight-lilac: "#dfd2f4"
  highlight-lilac-dark: "#4b3a78"
  pen-purple: "#8f68cf"
  pen-purple-dark: "#a98be0"
  ground-text: "#dfeadf"
  hills-far: "#12452f"
  hills-far-dark: "#123527"
  hills-near: "#1f8a4c"
  hills-near-dark: "#1b6039"
  hills-pale: "#b9d6bf"
  hills-pale-dark: "#1f3d2d"
  hills-sky: "#edf3ec"
  hills-sky-dark: "#17211b"
  sunset-sky: "#d2482b"
  sunset-sky-dark: "#7d2f1f"
  sunset-sun: "#f5e6c8"
  sunset-sun-dark: "#d8c49c"
  sunset-ridge: "#b23a2c"
  sunset-ridge-dark: "#6a2620"
  sunset-far: "#8a2338"
  sunset-far-dark: "#541726"
  sunset-near: "#5a1324"
  sunset-near-dark: "#320b16"
  paper-white: "#ffffff"
  warm-stone: "#f2f1ee"
  espresso-ink: "#14120f"
  muted-roast: "#56514a"
  hairline-stone: "#dedcd7"
  field-stone: "#8a8379"
  roast-charcoal-bg: "#121110"
  roast-charcoal-surface: "#181715"
  roast-charcoal-sunken: "#23211e"
  ink-dark: "#f1eee9"
  muted-stone-dark: "#b6b0a6"
  hairline-dark: "#34312c"
  field-dark: "#7a746a"
  mark-sealed: "#2f6db5"
  mark-open: "#47a36b"
  mark-frozen: "#9b6fd6"
  mark-empty: "#8c8279"
  bean-cream: "#f5efe4"
typography:
  page-title:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "clamp(1.7rem, 5vw, 2.3rem)"
    fontWeight: 700
    lineHeight: 1.15
  stat-numeral:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "1.4rem"
    fontWeight: 700
    lineHeight: 1.25
  hero-numeral:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "2rem"
    fontWeight: 700
    lineHeight: 1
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
  panel-heading:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "1.05rem"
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
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.2
  receipt:
    fontFamily: 'ui-monospace, Menlo, Consolas, "Liberation Mono", monospace'
    fontSize: "0.9rem"
    fontWeight: 400
    lineHeight: 1.5
  rewind-heading:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "clamp(1.45rem, 4vw, 1.85rem)"
    fontWeight: 700
    lineHeight: 1.15
  rewind-figure:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "clamp(1.6rem, 6vw, 2.25rem)"
    fontWeight: 700
    lineHeight: 1.25
  rewind-stat:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "clamp(1.18rem, 4.5vw, 1.5rem)"
    fontWeight: 700
    lineHeight: 1.25
  rewind-year:
    fontFamily: '"Schibsted Grotesk Variable", system-ui, sans-serif'
    fontSize: "clamp(5rem, 22vw, 10rem)"
    fontWeight: 900
    lineHeight: 0.82
rounded:
  chip: "4px"
  control: "6px"
  sheet: "0.9rem"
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

Off Roast should look like the printed tasting card tucked inside a specialty coffee bag. Screens carry little chrome, so the first things you see are what's on hand, how many days each bag has rested, and its tasting notes. Desktop and mobile get equal attention: wide screens use tables, and narrow screens stack cards.

It avoids café kitsch (steaming mugs, latte art, rustic wood), heavy dashboard chrome and decorative gradients. Surfaces are warm neutrals divided by 1px hairlines, everything is set in one neo-grotesque typeface, and every color has one job.

**Key Characteristics:**
- Quiet controls with 44px touch targets on coarse pointers.
- Flat surfaces separated by warm 1px hairline borders instead of drop shadows.
- In the app, color only for bag state, tasting-note flavor families, primary actions and destructive warnings. Public pages add highlights and pictures (see Color jobs).
- Light and dark appearance follow the device setting.

## Brand

The visual guide (every logo file, swatch and type sample) is the unlisted page at [offroast.app/guidelines](https://offroast.app/guidelines), built from `src/pages/guidelines.astro`.

### Name
"Days off roast" is how light-roast enthusiasts talk about rest, and the app is built around that one number. In running text, UI copy, page titles and metadata the name is **Off Roast** (two words, title case), never OffRoast, Off-Roast, OFF ROAST or Offroast. The domain is `offroast.app`. Write "21 days off roast" (not "21 days old"), "21d" in tight spaces, and "Peak in 3 days" (not "Almost ready!").

### Voice
An enthusiast talking to an enthusiast: exact, unfussy, a little dry.
- **Precise:** days, grams and dates, always with units. "180g left, about 6 brews."
- **Insider:** use the field's words (rest, degassing, opening up, frozen) without explaining them.
- **Calm:** no exclamation marks, streaks, confetti or celebrations. A bag reaching its window is just news.
- **Short:** sentence-case labels, one line where possible. "Freeze", not "Move to freezer".

### Terms
- **Days off roast:** days since the roast date, minus days frozen. "21d" in tight spaces.
- **Rest window:** the days a bag tastes best. Default 18 to 42, settable per bag.
- **Opening up:** the stretch just before the window, when a bag starts showing its notes.
- **Runway:** how long the coffee on hand lasts at the weekly amount.

### Logo
The wordmark is lowercase **off roast** in Schibsted Grotesk 900 with -0.06em tracking. A two-tone coffee bean takes the place of the **o** in "off": ink on the left half, roast on the right, split by a curved cleft. The two f's are ordinary separate letters (no ligature). The lettering in every wordmark SVG is converted to outlines, so it renders without the font installed.

| File | Use |
|---|---|
| `public/brand/wordmark.svg` | Primary. Ink letters, ink and terracotta bean. Light grounds. |
| `public/brand/wordmark-reversed.svg` | Cream letters and bean. Dark grounds (espresso `#14120f`). |
| `public/brand/logo/wordmark-on-terracotta.svg` | Ink letters, cream and ink bean. Terracotta ground `#c96b38`. |
| `public/brand/logo/wordmark-mono-ink.svg` | One color, ink. Print and embossing. |
| `public/brand/logo/wordmark-mono-white.svg` | One color, white. Photos and dark single-color use. |
| `public/brand/logo/wordmark-stacked.svg` | "off" over "roast". Square spaces. |
| `public/brand/app-icon.svg` | 512x512. Cream and terracotta bean on an espresso gradient. Platform masks apply the corners; don't bake in rounding. |
| `public/brand/favicon.svg` | Solid terracotta bean. Anything under 20px. |

Logo colors: bean ink `#14120f`, bean roast `#9a4a1f` (`#e08a55` on dark), bean cream `#f5efe4`, icon bean `#c96b38`, icon ground `#221e1a` to `#14120f`, terracotta ground `#c96b38`.

**Bean geometry** (for rebuilding in code), in a 24x24 box: ellipse `cx=12 cy=12 rx=8.3 ry=9.6` rotated -16 degrees about the center. The cleft is empty space along `M12 3 C9.3 8.4 14.7 15.6 12 21`, 1.7 wide with round ends. Copy the two finished halves from `favicon.svg`. Never cut the cleft with a mask or clip path: Safari draws those at low resolution and the bean smears. After changing a drawing, raise the version in `src/shared/brand.ts` and `manifest.webmanifest`, because browsers keep the old file for days. When the wordmark is set live in HTML, size the bean at 0.7em, push it down 0.07em from the baseline, and use margins of -0.04em on the left and -0.085em on the right so it sits as close to the first f as a real o would.

**Usage:** clear space of one bean height on every side. Minimum size is 72px wide on screen and 20mm in print; below that use the icon or favicon alone. Below 20px the bean is solid terracotta, because the split doesn't hold up at favicon size.

### Color jobs
Off Roast is white (near-black in dark mode), and its color comes from the coffee bags. Each color has one job, on public pages and in the app:

| Color | Job |
|---|---|
| **Terracotta** (`accent`) | Buttons, links and focus rings, everywhere. The one exception is the homepage's reorder heading and chart |
| **Purple** (`highlight`, `pen`) | Highlighted words, circled numbers and underlines |
| **Green** (`ground` and the hills) | The ground every public page ends on, creating an account, and the end of the homepage |
| **Red sunset** | Welcome moments: the empty queue and emails |

### Pictures
The hills and sunset are flat shapes redrawn from the Huila and Nyeri bags, with the bag standing in them. They are decorative (`aria-hidden`), and every shape has a darker value in dark mode.

| Picture | Light | Dark |
|---|---|---|
| Hills: pale, near, far and ground, sky | `#b9d6bf`, `#1f8a4c`, `#12452f`, `#edf3ec` | `#1f3d2d`, `#1b6039`, `#123527`, `#17211b` |
| Sunset: sky, sun, ridge, far hill, near hill | `#d2482b`, `#f5e6c8`, `#b23a2c`, `#8a2338`, `#5a1324` | `#7d2f1f`, `#d8c49c`, `#6a2620`, `#541726`, `#320b16` |

- **Pictures never stop at a straight cut on the page.** The public footer is the ground (`Ground.astro`): its curved top edge covers the end of the page, and pictures stand behind it. Inside a panel, the frame is the edge.
- **Show the whole bag, or stand it behind a hill.** Never crop one with a straight line.
- A page that shows one bag loads that bag's own file (`coffee-bag-huila.webp`, `coffee-bag-nyeri.webp`), not the sheet of three.
- Never put text on a picture. The footer's links sit on its solid ground, in `#dfeadf`.
- One picture per page.
- Creating an account and "Your account is ready" share one layout (`HillsPanel.astro`): hills and the Huila bag on the left, the form on the right with no card around it. On phones the form comes first and the bag stands below it.
- Everyday signed-in screens have no pictures. The empty queue is the only one.
- State chips keep their own blue, green and purple. Don't use a picture color to mean a bag state.

### Landing page
The homepage (`src/components/landing/`) uses the app's tokens. Only these are its own:

- **Type:** headlines are weight 600 with -0.04em tracking and fluid sizes (h1 `clamp(4rem, 7.25vw, 6.5rem)`, h2 via `--heading-size`). These display sizes are landing-only and stay out of the app ramp.
- **Spacing (phones):** `--section-space` (`3.5rem`) above and below every section, `1rem` from heading to text, `1.75rem` from text to content.
- **Motion:** one ease, `--ease` (`cubic-bezier(0.22, 1, 0.36, 1)`), for movement, with no overshoot. Short color fades use `ease-out`.
- **Receipt:** paper `#fffdf8`, ink `#14120f` and a red pen circle `#bd4223` in both modes, because it's a printed object. Its text is set in the `receipt` monospace stack, with capitals only for labels.
- **Illustration:** the rest comparison's frost blues and the bags' drop shadows belong to the bag artwork, not to UI chrome.

## Colors

Warm ink and stone neutrals, one terracotta accent, and tint families for bag states and tasting notes.

### Primary
- **Roasted Terracotta** (`roasted-terracotta` in light mode, `roasted-terracotta-dark` in dark mode): primary buttons, the mobile Add Bag button, text links and keyboard focus rings. Hover darkens it toward ink with an 86% color-mix instead of a separate swatch.
- **Danger Crimson** (`danger-crimson`): destructive actions (delete confirmations) and inline error notes.

### Highlight
- **Highlight Lilac** (`highlight-lilac` / `highlight-lilac-dark`): the marker behind a word or a short label, always with ink text.
- **Pen Purple** (`pen-purple` / `pen-purple-dark`): hand-drawn circles and underlines. Never text.

### Neutral
- **Paper White** (`paper-white` light) / **Roast Charcoal** (`roast-charcoal-bg`, `roast-charcoal-surface` dark): page canvas and card surfaces.
- **Warm Stone** (`warm-stone` light) / **Roast Charcoal Sunken** (`roast-charcoal-sunken` dark): hover fills for quiet buttons and menu items, and recessed areas.
- **Espresso Ink** (`espresso-ink` light) / **Dark Ink** (`ink-dark` dark): headings, bag names, rest-day numerals and active navigation.
- **Muted Roast** (`muted-roast` light) / **Muted Stone Dark** (`muted-stone-dark` dark): secondary metadata such as roaster, origin, roast dates, table headers and inactive navigation labels.
- **Hairline Stone** (`hairline-stone` light) / **Hairline Dark** (`hairline-dark` dark): every 1px structural border, table divider and plain chip outline.
- **Field Stone** (`field-stone` light) / **Field Dark** (`field-dark` dark): the outline of form fields and of radio or checkbox tiles. At least 3:1 on every surface, because the outline is what shows where the control is.

### Semantic State & Tasting Tones
- **State Marks** (`mark-sealed`, `mark-open`, `mark-frozen`, `mark-empty`): one per bag state, Sealed (blue), Open (green), Frozen (purple) and Empty (warm gray). They drive the chip fills and the board column backgrounds, which mix 35% of the state tone into the page.
- **Flavor Family Tones**: twelve foreground/background/bar tone utilities (`blue`, `olive`, `purple`, `green`, `gray`, `red`, `pink`, `yellow`, `orange`, `apricot`, `brown`, `slate`) with contrast of at least 5.2:1 in light mode and 6.8:1 in dark mode. Chips use `--tone-fg` and `--tone-bg`; chart bars and spectrum legends use `--tone-bar`. The ten families are Floral (`pink`), Red fruit (`red`), Citrus (`orange`), Stone fruit (`apricot`), Tropical fruit (`yellow`), Green fruit (`olive`), Tea & herbal (`green`), Dark fruit (`purple`), Cocoa & spice (`brown`) and Sugar (`slate`), always in that order. `blue` stays exclusive to Sealed and `gray` to Empty. A family's stored value isn't always its tone, so go through `FAMILY_TONE`.
- **Roast Ramp** (`--color-roast-1` to `--color-roast-7`): seven warm browns, lightest for Ultralight through darkest for Dark, used only in the Stats roast level chart. Steps are spaced at equal contrast, and dark mode keeps the same order on lighter steps.

### Named Rules
**The Signal-Only Color Rule.** In the app, bag state and tasting notes are the only colored parts of the content. Chrome, metadata, processing and varietal tags stay in neutral ink and stone.

**The Warm Neutral Rule.** No cool blue-grays and no pure `#000000`. Every gray, border and dark-mode surface leans warm.

## Typography

**Display Font:** Schibsted Grotesk Variable (with `system-ui, sans-serif` fallback)
**Body Font:** Schibsted Grotesk Variable (with `system-ui, sans-serif` fallback)
**Label/UI Font:** Schibsted Grotesk Variable (with `system-ui, sans-serif` fallback)

**Character:** One variable neo-grotesque sets the whole app. It stays legible at small mobile sizes, and weight does the work of separating headings, bag names and metadata.

### Hierarchy
- **Page Title** (700 bold, `clamp(1.7rem, 5vw, 2.3rem)`, line-height 1.15): screen headers inside `.page-head`.
- **Stat Numeral** (700 bold, `1.4rem`, line-height 1.25): the headline figure in a Stats panel, such as rest at opening or money spent. Money always uses proportional figures, because tabular figures space out the decimal point.
- **Hero Numeral** (700 bold, `2rem`, line-height 1): the days-rested figure on the bag page, and the one-time sign-in code. Nowhere else.
- **Section Heading / Wordmark** (700 bold, `1.25rem`, line-height 1.25): the top-left wordmark and major subheadings.
- **Card Title** (600 semibold, `1.15rem`, line-height 1.3): bag names on mobile cards and the rest-day numerals (`1.15rem` bold).
- **Panel Heading** (600 semibold, `1.05rem`, line-height 1.3): the `h2` of a bordered panel on Stats, the order page and the bag page.
- **Body** (400 regular, `1rem`, line-height 1.5): default text, form inputs, and bag names in desktop tables (600 semibold).
- **UI / Table** (400 regular, `0.9rem`, line-height 1.4): the stats line, table cells, secondary card metadata, small buttons and fields, and stacked form labels.
- **Label / Chip** (400 regular, `0.82rem`, line-height 1.5): state chips, processing and varietal tags, and colored tasting-note chips.
- **Tab Label / Micro** (400 regular / 600 active, `0.75rem`, line-height 1.2): mobile bottom navigation labels, chart axis ticks and `.tag-mini`.
- **Rewind** (700 bold): the Rewind deck has its own display steps, `text-rewind` for card headings, `text-rewind-figure` and `text-rewind-stat` for totals, and `text-rewind-year` (900) for the cover year. Nowhere else.

Every size is a token in `@theme` (`text-micro`, `text-label`, `text-ui`, `text-body`, `text-panel`, `text-card`, `text-section`, `text-stat`, `text-hero`, `text-title`, plus the Rewind steps), and CSS uses `var(--text-*)`. Don't write arbitrary `text-[…rem]` sizes; if a new step is really needed, add a token and document it here.

**Weights.** 400 for body and labels, 600 for names, buttons, active states and panel headings, 700 for page, section and numeral headings. 500 is only for inline emphasis inside UI text: settings row titles, values in definition lists, linked titles in lists, table row headers and toast titles. It never goes on headings, chips, buttons or muted labels.

### Named Rules
**The Days Wording Rule.** Rest is counted in days rested. Tables and cards with a "Rested" header or a numeral show just "days" (or "d" on compact board cards); standalone figures and prose say "days rested". "Days off roast" is for brand and marketing copy.

**The Tabular Rest Rule.** Numbers compared across rows or columns, such as rest days and board column counts, always use `font-variant-numeric: tabular-nums`. Money is the exception: tabular figures space out its decimal point, so prices stay proportional and right-aligned.

**The Standalone Bag Name Rule.** Whenever a coffee's name appears on its own without a separate roaster line (action sheets, toasts, confirmations, notifications, page titles and screen-reader labels), preface it with the roaster ("Shoebox Finca La Soledad Bourbon") unless the title already equals or starts with the roaster. On web, use `bagFullTitle` in `src/shared/bag-title.ts`. Keep the roaster separate on cards, tables and headings where it has its own metadata line.

## Layout

The layout switches once, at the `md` breakpoint (`48rem` / 768px):

- **Container:** centered, `max-width: 76rem`, with `1.25rem` (`px-5`) side gutters.
- **Mobile (`< 48rem`):** a fixed bottom tab bar (`min-height: 3.5rem` plus `env(safe-area-inset-bottom)`) with five slots and a round Add Bag button in the middle. Main content leaves `6rem + safe-area-inset-bottom` of clearance at the bottom. Bag lists are stacks of cards with a `0.75rem` gap.
- **Desktop (`>= 48rem`):** a top navigation bar (`min-height: 3.5rem`) with an active underline, a Settings link and a compact Add Bag button. The bottom tab bar is hidden, and bag lists become full-width bordered tables with sticky headers.
- **Board Grid:** auto-fit columns (`repeat(auto-fit, minmax(min(16rem, 100%), 1fr))`) with `1rem` gaps and `items-start`, so each column grows on its own.
- **Stats Strip:** one line with the runway and grams on hand, directly below the header on every screen.
- **Stats page:** Opening and finishing leads, with two donuts beside it (Bags on hand, which leaves out Empty, and Roast level); the three cards share one row from `xl`, and below that the donuts pair up under it. Origins and Processes also open as donuts of the top five plus an "N other" slice that switches to bars. Each donut card has a Donut / Bars segmented control (icon buttons with `aria-pressed`), remembered per card in localStorage. Donut legends list every slice's count and percent. Beside the donut they are sized to their content so counts sit next to their labels, and labels wrap only between words; on cards under `23rem` (phones and tablet pairs) the donut sits centered above a full-width legend with hairline dividers, so each count lines up at the right edge. Origin and process donuts are the one exception to the Signal-Only Color Rule: a single-hue terracotta ramp (the accent mixed into `--color-rank-fade` at 100, 82, 66, 52 and 40%, strongest for the largest; the fade is white in light mode and a warm mid-gray in dark mode so small slices never sink into the card) with "N other" in neutral stone, so they never read as a bag state or flavor. Then three headed sections (Roasters, Coffees, Flavors), with Spending last as the least important. Plain muted text links under the page title reach each one, in a single row that scrolls sideways on narrow screens so they never read as filter tabs. Bar rows put the label and count on one line with the bar below it, so long names wrap instead of truncating; the roasters chart switches to label, bar and count side by side once its container is `36rem` wide.

## Elevation & Depth

Surfaces are flat. 1px `hairline-stone` (or `hairline-dark`) borders contain and separate them. Cards, tables and buttons have no shadow at rest.

### Shadow Vocabulary
- **Float** (`--shadow-float`, `0 8px 24px rgb(0 0 0 / 0.14)` in light mode and `0 10px 28px rgb(0 0 0 / 0.48)` in dark mode): only for floating overlays: action popovers (`.bag-menu`), toasts (`.offroast-toast`) and a chip being dragged.

### Named Rules
**The Flat-By-Default Rule.** Resting surfaces never cast shadows. `--shadow-float` is only for overlays above the page flow.

## Shapes

Corners are small, and nothing is pill-shaped except the mobile Add button:

- **Controls, Cards, Tables & Menus:** `6px` (`rounded-md`) corners with 1px solid hairline borders.
- **Chips & Menu Items:** `4px` (`rounded`) corners, so dense tag clusters look like cut labels.
- **Mobile Add Button:** a circle (`9999px`) in the center slot of the bottom tab bar, the only round action in the app. The homepage's plus and minus buttons are round too. Switch tracks, knobs and legend dots are also round, but they aren't actions.
- **Bottom Sheet:** the action menu becomes a bottom sheet on phones, with `0.9rem` top corners.
- **Spelling:** write `rounded` (4px) and `rounded-md` (6px) in markup, and `4px` / `6px` in CSS.
- **Active Navigation Indicators:** a flat 2px bottom border on desktop top links, and a 3px top pip (`2rem` wide, rounded at the bottom) on mobile tabs.

## Components

Controls have large touch targets, crisp borders and little motion. The colored chips carry most of the visual weight.

### Buttons
- **Shape:** `6px` radius and `min-height: 2.75rem` (44px) for phone tapping.
- **Primary:** solid `roasted-terracotta` background, `paper-white` semibold text, `0 1.1rem` horizontal padding. Main content has at most one primary button at a time; the Add Bag button in the navigation is chrome and doesn't count.
- **Hover / Focus:** primary hover mixes 86% accent with 14% ink. Pressing shifts the button `translateY(1px)`, except under `prefers-reduced-motion`. Keyboard focus is a 2px `roasted-terracotta` outline offset by 2px.
- **Quiet / Danger:** transparent background, 1px `hairline-stone` border, and `espresso-ink` (quiet) or `danger-crimson` (danger) text. Hover fills with `warm-stone`.
- **Small:** `2.1rem` tall (`0.9rem` text, `0 0.75rem` padding) on fine pointers, growing back to `2.75rem` on coarse pointers.

### Control Sizes
Two sizes, and every control in a row uses the same one:
- **Default (`2.75rem`):** forms and the values they edit: the bag form, sign-in, passkey rename, numeric fields in settings rows, and their Save buttons.
- **Small (`2.1rem`, `2.75rem` on coarse pointers):** toolbars that search, filter or change the view of a list, and controls in a page header. History's filter row and the settings list toolbar use it.

### Toolbars
- **Search:** the `SearchField` component, a small field with a muted magnifying glass inside on the left, `14rem` preferred width up to `max-w-sm`.
- **View switch:** a bordered small button (`.view-switch`) holding a mini track and knob and a label, for view options that apply at once and are remembered per browser (such as Group by family). Off is `muted-roast` text with a `switch-off` track; on is `espresso-ink` text with a `roasted-terracotta` track. The full-size switch stays inside settings rows for saved preferences.

### Chips
- **Style:** inline labels with a `4px` radius, `0.1rem 0.5rem` padding and `0.82rem` text, wrapping in clusters with a `0.3rem` gap.
- **Plain Variant:** transparent background, 1px `hairline-stone` border, `muted-roast` text. Used for processing methods, varietals and unassigned tasting notes.
- **Toned Variant:** no border, a tinted background (`--tone-bg`) and matching high-contrast text (`--tone-fg`). Used only for bag states and tasting-note flavor families.
- **Movable:** tasting notes in the bag form can be dragged by their name, with a 2px `roasted-terracotta` bar marking the landing gap and `--shadow-float` under the held chip. Selecting a chip draws a 2px `espresso-ink` ring and opens a row with its place and quiet Earlier and Later buttons, so nothing depends on dragging.

### Cards / Containers
- **Corner Style:** `6px` radius.
- **Background:** `paper-white` (light) / `roast-charcoal-surface` (dark).
- **Shadow Strategy:** none at rest (see Elevation & Depth).
- **Border:** 1px solid `hairline-stone` / `hairline-dark`.
- **Internal Padding:** `1.75rem` on standalone form and auth cards (`.card`), `1rem 1.1rem` on mobile bag cards, `0.75rem 0.85rem` on compact board cards.

### Inputs / Fields
- **Style:** full width, `2.75rem` tall, `6px` radius, 1px `field-stone` border, `paper-white` background, `0 0.85rem` padding. `select` fields draw a two-stroke CSS chevron in `muted-roast`.
- **Hover / Focus:** the border turns `muted-roast` on hover. Focus draws a 2px `roasted-terracotta` outline directly over the border (offset -1px), so a field never shows two nested outlines. Buttons keep the 2px offset ring.

### Navigation
- **Signed-out pages:** the homepage, help, changelog, legal and sign-in pages share `PublicHeader` and `PublicFooter`, both starting with a skip link. The header is the page color with a hairline, as tall as the app's (`3.5rem`), with a terracotta action button, so signing in doesn't change the frame. The footer is the green ground (see Pictures). On phones it's the wordmark over one row of links, spread evenly between the page margins, and it wraps below `22.4em`. The green continues behind Safari's toolbar at the end of the page. Below `48rem`, the links move into a menu. The demo uses the app navigation below.
- **Desktop:** header with a 1px bottom hairline, the bold wordmark on the left, text links with a 2px `espresso-ink` underline for the active page, and Settings plus a compact Add Bag button on the right.
- **Mobile:** a fixed bottom tab bar (`95%` surface with backdrop blur) with five equal columns, a 3px `espresso-ink` indicator on top of the active tab, and the round terracotta Add Bag button in the middle. The tabs are Queue, Stats, Add, History and Settings.
- **Settings:** one `Settings` heading over sub-pages in groups: Account, then Preferences (General, Rest, Prices), then Lists (Roasters, Origins, Processes, Varieties, Tasting notes). Settings opens on Account, or on General in the demo, which has no account. From `md` up the groups sit in a left rail with small muted labels, the current page in semibold ink on a `warm-stone` fill, beside a content column capped at `46rem`. Below `md`, where the tab bar appears, a full-width button names the group and page (“Lists / Tasting notes”) and opens the same rail as a sheet from the bottom of the screen. The rail and the sheet are one list (`SettingsNav`), so their order and labels always match.
- **Settings panels:** each section is an `h2` with a muted intro line over a bordered `paper-white` panel (`.settings-panel`) of hairline-separated rows (`.settings-row`): title and hint on the left, the control on the right, wrapping under the text on narrow screens. Numeric fields carry a muted unit (`g`, `bags`, `%`, `days`), at the same size as the number. A single field saves itself on blur or Enter and shows a muted check inside its left edge for 2 seconds, with "Saving…" and "Saved" announced to screen readers (`FieldStatus`); a group of fields (the roast-level table) has its own Save. Lists (roasters, origins, notes and so on) show one quiet row per item: the name, its bag count, and at most one muted summary on the right (a roaster's minimum rest, a note's family). Notes grouped by family sit under one row per family, closed at first except No family. Selecting a row opens one editor at a time beneath it, on a sunken panel with labeled fields (`.editor-field`): name, the item's own setting, merge, a link to its bags, and Delete when unused. Intros and hints stay to one short line, or go when the control explains itself.

### Native iOS

The app follows Apple's conventions over the website's look. Use system colors for backgrounds, text, separators and the accent (brown by default). State labels and tasting-note families use the website's exact colors, in place of the palette above, except muted text, which is a darker gray (`#636366`, dark `#AEAEB2`) than Apple's secondary label so it stays readable. Respect the member's typeface, accent and appearance choices. Bag rows put the roaster above the name and origin with process below it, without slashes, one line each, then as many tasting notes as fit and `+N`.

- Use a native tab bar for Queue, Stats and History. Settings opens from a gear at the top of each. Keep the bar on every page and don't minimize it on scroll.
- Use standard large titles, with no subtitles or custom title layouts.
- Give section headings headline weight and primary ink, with counts alongside in muted tabular figures. Read the title and count as one heading.
- In Queue, show the reason for Up Next and the days rested together. The bag page holds the action.
- Color an action by the state it leads to: Open green, Freeze purple, Thaw and Put Back blue. Finish is a quiet gray and Delete red.
- On the bag page, show identity and state, then the timing in equal columns, then the action.
- Use red for past peak and the accent for the last week of peak, always with words. The first empty Queue uses the decorative Nyeri sunset in both appearances.
- Group History by month and year. Show days rested at opening when known. Reopen returns the bag to the open group in Queue.
- Start a fresh Add Bag with no roast date. Offer the last bag's date as a shortcut. Keep the chosen date for Add Another.
- At accessibility text sizes, stack actions and values. Keep names readable in full. Fade undo notices with Reduce Motion.

### Signature Components
- **Bag Card & Rest Days Counter:** the top row of a mobile bag card has `StateChip` on the left and `RestDays` on the right (a bold `1.15rem` tabular numeral and a muted `days` label). Below it come the semibold bag name, a muted `Roaster / Origin` line, the tag chips, and a footer with the roast date and either Freeze/Thaw or the action menu.
- **Up Next:** a borderless hairline-ruled band (`border-y border-line` on `bg`) between the Queue header and the filter tabs, shown on All, Sealed and Frozen (hidden on Open). From `md` up, a semibold ink "Up next" label with a smaller muted "Why?" popover trigger and full-height vertical hairline sit left of a two-line block: the semibold bag link, muted `Roaster / Origin`, `StateChip` and optional `CaffeineChip` on line 1, and the readiness reason (or rest-windows-off fallback) plus tabular `days rested` on line 2. No duplicate rest ruler. On the right sits a compact action button ("Open bag" with a scissors icon for sealed bags, or "Thaw" with a box-arrow-up icon for frozen bags, keeping the thawed bag in Up next as Sealed), focusable with `o`. When rest windows are on and the pick is still resting, the button turns quiet ("Open bag anyway" or "Thaw anyway"). Below `md`, "Up next" and "Why?" pair with the state and caffeine chips at the top. The same bag carries an accent "Up next" label beside its name in the list below.
- **Rewind Cover:** the one inverted surface in the app. The cover card is filled with `ink` and set in `bg`, with the year at weight 900 up to `10rem` and its four totals rising in one short stagger (none under reduced motion). Other Rewind cards stay on `surface`.
- **Board Column:** a container tinted with 35% of the state tone mixed into the page background, with a 1px hairline border. A state chip and a right-aligned tabular bag count sit at the top. Empty has no column: dragging a card shows an Empty target in the dock at the top, and finished bags live in History.

### Toasts
- **Shape:** `surface` background, `6px` corners, `--shadow-float`, and a 1px `ink` border in light mode (a 25% ink mix in dark mode). Errors use a `danger` border.
- **State chip and timer:** a bag-state toast takes its chip colors and the 3px timer bar along the bottom edge from the matching tone utility (`tone-blue` for Sealed, `tone-green` for Open, `tone-purple` for Frozen, `tone-gray` for Empty, `tone-red` for errors). Other toasts use the accent.

## Do's and Don'ts

### Do:
- **Do** keep `min-height: 2.75rem` (44px) on every interactive control on coarse pointers, including `.btn-small` and `.field-small`.
- **Do** use color only for the jobs listed under Color jobs, bag state, tasting-note flavor chips, focus outlines and destructive errors.
- **Do** use `tabular-nums` for rest-day counts, bag totals and numeric table columns.
- **Do** add light and dark `prefers-color-scheme` tokens for every new surface or tone.

### Don't:
- **Don't** add drop shadows to cards, tables or resting buttons. `--shadow-float` is only for popovers, menus, toasts and a chip being dragged.
- **Don't** put text on a picture, or add a picture to an everyday signed-in screen.
- **Don't** add café kitsch (steaming mugs, latte-art motifs, wood textures) or decorative gradients.
- **Don't** color processing, varietal, roaster or origin tags. They stay plain neutral chips or muted text.
- **Don't** use dark-roast cues (oily brown beans, fire, flames) or scattered decorative beans. Off Roast is for light-roast people.
- **Don't** add a second display font or cool-gray hex values outside the warm stone and charcoal tokens.
- **Don't** use middots (`·`) as UI separators. Use commas, slashes (`/`) or spacing.
