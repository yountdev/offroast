# Off Roast

A private tracker for coffee bags: roaster, origin, roast and rest dates, freezes, and how fast the stash is going. It runs as one Cloudflare Worker, with Astro and Svelte for the pages, D1 for data and R2 for nightly backups.

Signed-out visitors see the Off Roast preview at `/`. The calculator runs in the browser and the examples use fictional bags. Signing in opens the private Queue at the same URL. Registration is still closed.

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

To preview the signed-out page when local auth bypass is enabled, run `npm run preview -- --var DEV_BYPASS_AUTH:0 --infer-origin-from-routes=false` and open the local URL in a signed-out browser.

## Deploy

Pushes to `main` deploy through GitHub Actions. The `production` environment needs five secrets:

- `CLOUDFLARE_API_TOKEN`: made from the "Edit Cloudflare Workers" template, with D1 Edit added
- `CLOUDFLARE_ACCOUNT_ID`
- `APP_DOMAIN`: custom domain for the Worker (e.g. `coffee.example.com`)
- `OWNER_EMAIL`: email address allowed to receive backup sign-in links
- `MAIL_FROM`: sender address for sign-in emails (e.g. `coffee@example.com`)

## API

The Worker exposes a bearer-token JSON API at `/api/v1` for a future iOS client. There is no iOS app yet; [docs/ios-api.md](docs/ios-api.md) documents the backend endpoints. These secrets are optional, set with `wrangler secret put`:

- `APPLE_APP_IDS`: `TEAMID.bundle.id`, comma-separated, served in `/.well-known/apple-app-site-association` so an iOS client can use this domain's passkeys
- `APNS_KEY` (the `.p8` file's text), `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC` (the bundle id) turn on rest reminders by push

## Backups

The Worker saves a JSON backup to R2 every night. [docs/restore.md](docs/restore.md) has the restore steps.
