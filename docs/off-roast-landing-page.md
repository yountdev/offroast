# Off Roast · Brand review and public landing page plan

**Recommendation** — Keep the name and the roaster-card look. Make the resting timeline the most recognizable part of Off Roast. The first screen should help a home brewer decide which bag to open next.

## 1. Brand critique

**The name earns its place.** Parchment evokes the paper label. Off Roast gives a light-roast enthusiast a phrase they can use while looking at a bag. Someone encountering the name cold could still mistake it for a roaster. Put “coffee bag tracker” in the first screen and the page title.

**The typography and palette fit the task.** Schibsted Grotesk, aligned numerals, warm paper and terracotta already work in the app. Keep them. Much of the kit restates [the existing design system](../DESIGN.md). Its best new contribution is the idea of showing time across every bag. A visitor should recognize Off Roast from the rows of days even with the logo covered.

**The wordmark needs a spacing pass.** The split bean works as an initial “o” at display size. In the outlined SVG the two f crossbars meet and the end of “roast” crowds together. At the proposed 72 px minimum it reads almost as one word. Loosen those pairs by hand, preserve a clear word space and try 112–128 px in the header. Check the result at actual size in both themes. Keep the bean alone for the tab icon.

**Clean up the handoff.** The HTML guide shows both uppercase and lowercase stacked marks, two different bean shapes for the app icon, and clearance measured by both width and height. Use one approved set of SVGs throughout the guide, one clearance rule and a separate section for concepts. Add UTF-8 and viewport declarations. The local preview showed broken punctuation.

**The timeline is stronger than the curve.** The guide plots five coffees on a single mathematical curve with no named vertical measure. That makes a sample rest window look like a prediction of flavor. At phone width the graph drops the coffee names, precisely what someone needs to choose a bag. Keep the shaded interval and the moving marker. Give each coffee its own labeled row on a shared scale.

**Use plain language for the first visit.** “Opens in 9 days” beside a Sealed badge could mean a change of bag state. Use “9 days until your window” when a window exists. Say “days rested” for the adjusted count and “days since roast” for calendar time. Save “runway” for the app after showing what it means in weeks.

## 2. First screen

Write for someone juggling two or more bags, including a bag in the freezer. The example should also make sense to someone who keeps everything on the shelf.

> Coffee bag tracker
>
> **Which bag should you open next?**
>
> Off Roast tracks how long each coffee has rested since roast day. Freeze a bag and the count pauses. Thaw it and the count picks up where it left off.

### Same roast date. A week apart.

Show two sample coffees, both roasted on November 1, viewed on November 22. Keep both names, counts and freeze histories visible without interaction.

| Sample coffee | Storage history | Days rested | Once resting windows ship |
| --- | --- | ---: | --- |
| Kenya · Nyeri | On the shelf | 21 | In your window |
| Ethiopia · Guji | Frozen Nov 8–15, then thawed | 14 | 4 days until your window |

Draw a thin horizontal scale under each name with a prominent day marker. Align the two scales and keep the counts in a right-aligned column. Label the axis “Days rested.” The end of the scale has no implied expiry date.

One optional control under Guji, **Include a week in the freezer**, starts checked. Uncheck it and Guji moves from 14 to 21, level with Nyeri. Recheck it and the gap returns. Update the storage label and spoken result together. The example runs locally and saves nothing. The [app’s calculation](../src/shared/rest.ts) gives 21 and 14 for these dates.

**When resting timelines ship**, use the product’s actual timeline component here. Add a shaded band, a text range and relative status for bags with a target. The table illustrates a sample window of days 18–42. The source of a window, its defaults and whether users can edit it are open product decisions. Keep elapsed rest visible without a target. For a currently frozen bag say “Paused at 14 days” and avoid a projected calendar date until thaw.

## 3. Page order and launch states

1. **Header.** Wordmark left, Sign in right. During the owner-only preview keep sign-in available at its existing URL and out of the main pitch. Omit Pricing until there is an offer to explain.
2. **Hero and comparison.** On wide screens put the pitch and primary action on the left, the two timelines on the right. On phones stack headline, short explanation, action and comparison. Use one shared paper surface with hairline dividers. Keep the day numbers larger than the bag names. No phone frame around the demo.
3. **“What’s on hand?”** Show a compact, read-only sample of the real Queue with Open, Sealed and Frozen bags. Pair it with “600 g on hand · About 3 weeks at 200 g a week.” The estimate uses recorded bag weights and weekly consumption. Avoid implying automatic tracking of each brew.
4. **Close.** Repeat the primary action after the example if signup is live. Include working privacy and contact links when available. Save the board, tag editor and yearly recap for discovery inside the app.

| Public access | Main action | Destination | Success signal |
| --- | --- | --- | --- |
| Preview only | Try the example | Focus the freezer control with “Public signup coming soon” beside the action | Visitor can explain the seven-day gap |
| Signup open | Start tracking | Registration, then Add bag with roast date easy to find | New user saves a first dated bag |

The access change and the timeline release can happen in either order. No waitlist or pricing model is assumed.

## 4. Build sequence

1. **Make the public route explicit.** Keep [the Queue](../src/pages/index.astro) at `/` for signed-in users, including `?view=frozen` and installed-app launches. Extract it into a private Astro component with its data queries. Allow anonymous page visits to `/` in [middleware](../src/middleware.ts) and render only the landing component for those visits. Preserve action checks, protected routes and private, no-store responses.
2. **Build the comparison in Astro.** Use [the existing styles](../src/styles/global.css), local font and fictional data. Render the full example on the server. Hydrate only the freezer control and its output. Reuse the rest calculation and state labels. Keep the preview independent of bag APIs, private photos and live inventory.
3. **Prepare discovery and identity.** Allow crawling of the public root in [robots.txt](../public/robots.txt) and make indexing opt-in in [Base.astro](../src/layouts/Base.astro). Keep sign-in and app pages unindexed. Use “Off Roast — Coffee bag and rest tracker” with a short description, canonical URL on the confirmed domain and a social image of the comparison. Coordinate the approved name across sign-in, email, passkeys and install icons before inviting users. Treat a domain move as separate work.
4. **Test the preview.** Check 320 and 390 px phones, desktop, both themes, keyboard, reduced motion and JavaScript disabled. Show the static comparison without an inert control. Verify a signed-out visitor gets no private bag data, private pages still redirect, private APIs reject anonymous requests and signed-in filters still work. Run `npm run check`, `npm test` and `npm run build` on Node 26.
5. **Open signup separately.** The [current sign-in flow](../src/actions/index.ts) is owner-only. Verify registration, account-specific data access and recovery with two test accounts before switching the action. When timelines arrive, test before, inside and after a window, a paused bag, a missing roast date and a bag beyond the visible scale.

Before launch, show the first screen to a few home brewers without explaining it. Ask “What does this track?” and “Why does Guji show fewer days?” If they think Off Roast sells coffee or predicts a universal best day, revise the first screen before adding more sections.

## 5. Preview implementation and artwork

The preview uses **Check a roast date** as its primary action. Visitors can enter a roast date and frozen days locally. The comparison includes a freezer switch and the sample queue has a weekly consumption slider. The public page and sign-in use Off Roast. The signed-in app retains its current Parchment identity.

The [public brand folder](../public/brand/) contains the adjusted wordmarks, original bean marks, touch icon and [social preview](../public/brand/preview.png). The [bag lineup](../public/brand/coffee-bags.webp) is one 864 × 576 transparent WebP. Each third maps to a sample coffee in [BagArt.astro](../src/components/landing/BagArt.astro). The labels and artwork are fictional.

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
