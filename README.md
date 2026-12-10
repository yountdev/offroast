# Coffee Tracker

A private tracker for coffee bags: roaster, origin, roast and rest dates, freezes, and how fast the stash is going. It runs as one Cloudflare Worker at coffee.example.com, with Astro and Svelte for the pages, D1 for data and R2 for nightly backups.

## Develop

Use Node 26 (see `.nvmrc`).

```sh
npm install
cp .dev.vars.example .dev.vars
npx wrangler d1 migrations apply DB --local
npm run dev
```

With `RP_ID=localhost`, sign-in links are printed to the console instead of emailed.

`npm run preview` builds and runs the Worker locally with Wrangler.

## Deploy

Pushes to `main` deploy through GitHub Actions. The `production` environment needs two secrets:

- `CLOUDFLARE_API_TOKEN`: made from the "Edit Cloudflare Workers" template, with D1 Edit added
- `CLOUDFLARE_ACCOUNT_ID`

## Backups

The Worker saves a JSON backup to R2 every night. [docs/restore.md](docs/restore.md) has the restore steps.
