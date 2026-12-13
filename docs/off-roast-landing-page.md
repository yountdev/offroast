# Off Roast: brand review and public landing page plan

Keep the name and the roaster-card look, and make the resting timeline the part people recognize. The first screen should help a home brewer decide which bag to open next.

## 1. Brand critique

**Name.** Parchment evokes the paper label. Off Roast gives a light-roast enthusiast a phrase to use while looking at a bag. Someone seeing the name for the first time could still take it for a roaster, so put "coffee bag tracker" on the first screen and in the page title.

**Typography and palette.** Schibsted Grotesk, aligned numerals, warm paper and terracotta already work in the app, so keep them. Much of the kit restates [the existing design system](../DESIGN.md). Its most useful new idea is showing time across every bag: a visitor should recognize Off Roast from the rows of days even with the logo covered.

**Wordmark spacing.** The split bean works as an initial "o" at display size. In the outlined SVG the two f crossbars meet and the end of "roast" crowds together, so at the proposed 72 px minimum it reads almost as one word. Loosen those pairs by hand, keep a clear word space and try 112 to 128 px in the header. Check the result at actual size in both themes. Use the bean alone for the tab icon.

**Handoff cleanup.** The HTML guide shows both uppercase and lowercase stacked marks, two different bean shapes for the app icon, and clearance measured by both width and height. Use one approved set of SVGs throughout, one clearance rule and a separate section for concepts. Add UTF-8 and viewport declarations; the local preview showed broken punctuation.

**Timeline over curve.** The guide plots five coffees on one mathematical curve with no named vertical axis, which makes a sample rest window look like a flavor prediction. At phone width the graph also drops the coffee names, and those are what someone needs to choose a bag. Keep the shaded interval and the moving marker, and give each coffee its own labeled row on a shared scale.

**Plain language for the first visit.** "Opens in 9 days" beside a Sealed badge could read as a change of bag state. Use "9 days until your window" when a window exists. Say "days rested" for the adjusted count and "days since roast" for calendar time. Hold "runway" back for the app, after showing what it means in weeks.

## 2. First screen

Write for someone with two or more bags going, one of them in the freezer. The example should still make sense to someone who keeps everything on the shelf.

> Coffee bag tracker
>
> **Which bag should you open next?**
>
> Off Roast tracks how long each coffee has rested since roast day. Freeze a bag and the count pauses. Thaw it and the count picks up where it left off.

### Same roast date, a week apart

Show two sample coffees, both roasted on November 1 and viewed on November 22. Keep both names, counts and freeze histories visible without interaction.

| Sample coffee | Storage history | Days rested | Once resting windows ship |
| --- | --- | ---: | --- |
| Kenya / Nyeri | On the shelf | 21 | In your window |
| Ethiopia / Guji | Frozen Nov 8 to 15, then thawed | 14 | 4 days until your window |

Draw a thin horizontal scale under each name with a prominent day marker. Align the two scales and keep the counts in a right-aligned column. Label the axis "Days rested." The scale's end does not imply an expiry date.

One optional control under Guji, **Include a week in the freezer**, starts checked. Unchecking it moves Guji from 14 to 21, level with Nyeri, and checking it again brings the gap back. Update the storage label and the spoken result together. The example runs locally and saves nothing. The [app's calculation](../src/shared/rest.ts) gives 21 and 14 for these dates.

When resting timelines ship, use the product's real timeline component here, with a shaded band, a text range and relative status for bags with a target. The table uses a sample window of days 18 to 42. Where a window comes from, its defaults and whether users can edit it are still open product decisions. Keep elapsed rest visible when there is no target. For a bag that is frozen now, say "Paused at 14 days" and don't project a calendar date until it thaws.

## 3. Page order and launch states

1. **Header.** Wordmark on the left, Sign in on the right. During the owner-only preview, keep sign-in at its existing URL and out of the main pitch. Leave out Pricing until there is an offer to explain.
2. **Hero and comparison.** On wide screens, put the pitch and primary action on the left and the two timelines on the right. On phones, stack the headline, short explanation, action and comparison. Use one shared paper surface with hairline dividers. Keep the day numbers larger than the bag names, and don't put the demo in a phone frame.
3. **"What's on hand?"** Show a compact, read-only sample of the real Queue with Open, Sealed and Frozen bags, paired with "600 g on hand, about 3 weeks at 200 g a week." The estimate comes from recorded bag weights and weekly consumption, so don't imply that each brew is tracked.
4. **Close.** If signup is live, repeat the primary action after the example. Add working privacy and contact links when they exist. Leave the board, tag editor and yearly recap for people to find inside the app.

| Public access | Main action | Destination | Success signal |
| --- | --- | --- | --- |
| Preview only | Try the example | Focus the freezer control, with "Public signup coming soon" beside the action | Visitor can explain the seven-day gap |
| Signup open | Start tracking | Registration, then Add bag with the roast date easy to find | New user saves a first dated bag |

The access change and the timeline release can happen in either order. The plan assumes no waitlist or pricing model.

## 4. Build sequence

1. **Make the public route explicit.** Keep [the Queue](../src/pages/index.astro) at `/` for signed-in users, including `?view=frozen` and installed-app launches. Move it into a private Astro component along with its data queries. Allow anonymous visits to `/` in [middleware](../src/middleware.ts) and render only the landing component for them. Keep action checks, protected routes and private, no-store responses as they are.
2. **Build the comparison in Astro.** Use [the existing styles](../src/styles/global.css), the local font and fictional data. Render the full example on the server and hydrate only the freezer control and its output. Reuse the rest calculation and state labels. The preview must not depend on bag APIs, private photos or live inventory.
3. **Prepare discovery and identity.** Allow crawling of the public root in [robots.txt](../public/robots.txt) and make indexing opt-in in [Base.astro](../src/layouts/Base.astro). Keep sign-in and app pages unindexed. Use the title "Off Roast: coffee bag and rest tracker" with a short description, a canonical URL on the confirmed domain and a social image of the comparison. Use the approved name everywhere (sign-in, email, passkeys, install icons) before inviting users. A domain move is separate work.
4. **Test the preview.** Check 320 and 390 px phones, desktop, both themes, keyboard use, reduced motion and JavaScript disabled; without JavaScript, show the static comparison with no dead control. Verify that a signed-out visitor gets no private bag data, private pages still redirect, private APIs reject anonymous requests and signed-in filters still work. Run `npm run check`, `npm test` and `npm run build` on Node 26.
5. **Open signup separately.** The [current sign-in flow](../src/actions/index.ts) is owner-only. Before switching it, verify registration, per-account data access and recovery with two test accounts. When timelines arrive, test a bag before, inside and after its window, a paused bag, a missing roast date and a bag past the visible scale.

Before launch, show the first screen to a few home brewers without explaining it. Ask "What does this track?" and "Why does Guji show fewer days?" If they think Off Roast sells coffee or predicts one best day for everyone, revise the first screen before adding more sections.

## 5. Preview implementation and artwork

The preview's primary action is **Check a roast date**, where visitors enter a roast date and frozen days and get the result in the browser. The comparison has a freezer switch, and the sample queue has a weekly consumption slider. The public page, sign-in and the signed-in app all use the Off Roast name.

The [public brand folder](../public/brand/) holds the adjusted wordmarks, the original bean marks, the touch icon and the [social preview](../public/brand/preview.png). The [bag lineup](../public/brand/coffee-bags.webp) is one 864 × 576 transparent WebP, and each third maps to a sample coffee in [BagArt.astro](../src/components/landing/BagArt.astro). The labels and artwork are fictional.

<details>
<summary>Original artwork prompt for the built-in image generator</summary>

```text
Use case: product-mockup. Create ONE matching product lineup asset with transparent background for a specialty coffee tracker, a wide horizontal 3:2 studio catalog photograph. Exactly THREE equally spaced, separate, equally sized upright bags of premium light-roast coffee, standing on the same baseline in a perfectly straight row, each centered in its own third of the canvas. All front faces parallel to camera, eye level. Each whole pouch from sealed lip to base visible. Generous transparent gaps, no overlapping and no cropping. NO floor, NO background, NO props, NO ground shadows. Do not render a UI.
Three beautiful matte paper flat-bottom coffee pouches (250 g, each about 1.54 times taller than wide), slim heat-sealed top edge, tactile folds and little wrinkles, softly filled with coffee, photoreal. Broad diffused light from upper left. The design feels like limited edition Japanese/Scandinavian coffee packaging, a coherent series. Large bold abstract two-color cut-paper landscape prints DIRECTLY on the lower two-thirds of each pouch, wrapping to the edges. Minimal, clean, graphic, collectible. At top a little breathing room below the seal then only one big, clear, bold mixed-case Swiss grotesk place name with a small widely spaced uppercase country below. No label stickers. 
Left bag: warm tomato-red burnt vermilion pouch, 'Nyeri' with 'KENYA' under in cream. Graphic: a large cream rising sun above two rolling dark oxblood hills on vermilion.
Middle bag: pastel powder lilac pouch, 'Guji' with 'ETHIOPIA' under in deep ultramarine blue. Graphic: expansive bold ultramarine and violet sweeping curvy wave shapes over pale lilac, curving up to the right.
Right bag: mint sage green pouch, 'Huila' with 'COLOMBIA' under in dark pine green. Graphic: stark, oversized stylized pine green and emerald overlapping mountain peaks on sage.
No other words or symbols whatsoever. No coffee cups, no beans, no shiny plastic, no render look. Art-directed studio product photo, genuinely transparent cutout PNG.
```

</details>
