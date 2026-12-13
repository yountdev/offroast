# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person, the owner, signed in with the only account (with plans to make it public later). He tracks the specialty coffee bags he buys and brews at home, mostly on desktop, while future users may rely on phones just as much. Desktop and mobile are equal priorities.

## Product Purpose

Off Roast replaces his Notion coffee bag database. It shows what's on hand, how many days each bag has rested (days since roast, minus days frozen), and which bags are frozen or thawed. It also shows stats by roaster and how many weeks the coffee on hand will last at his weekly amount (200 g a week by default). Success means he reaches for it instead of Notion.

## Operating Context

Used at home around brewing: adding a new bag, opening or freezing one, checking which bag has rested longest. Bags move between Sealed, Open, Frozen and Empty, and a bag can be frozen and thawed more than once.

## Capabilities and Constraints

- Astro with Svelte, running on Cloudflare Workers with a D1 database; nightly JSON backup to R2.
- Private: passkey sign-in, with an emailed link as the backup. One account only.
- Tags for roasters, origins, processing, varietals and tasting notes, with rename, merge and flavor families.
- Optional rest windows show when a coffee is resting, ready, at peak, or fading. Roast level sets the baseline. A bag's own rest recommendation takes precedence over the roaster's minimum, then the level default. Agtron and decaf can adjust the timing.
- Rest timelines pause in the freezer and speak in approximate weeks rather than exact calendar dates.
- Brew logging is out of scope.

## Brand Commitments

- Name: Off Roast.
- Equal quality on desktop and mobile.
- Follows the device's light and dark mode.
- State and tasting notes are the only colored parts of the interface.

## Evidence on Hand

76 bags imported from his Notion database on Dec 10, 2026.
