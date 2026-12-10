# Coffee Tracker

A private tracker for coffee bags: roaster, origin, roast and rest dates, freezes, and how fast the stash is going. It runs as one Cloudflare Worker at coffee.example.com, with Astro and Svelte for the pages, D1 for data and R2 for nightly backups.

## Develop

```sh
npm install
npm run dev
```

`npm run preview` builds and runs the Worker locally with Wrangler.

## Deploy

Pushes to `main` deploy through GitHub Actions. The `production` environment needs two secrets:

- `CLOUDFLARE_API_TOKEN`: made from the "Edit Cloudflare Workers" template, with D1 Edit added
- `CLOUDFLARE_ACCOUNT_ID`
