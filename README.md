<p align="center">
  <img src="public/brand/preview.png" alt="Off Roast: which bag should you open next?" width="720">
</p>

# Off Roast

Off Roast is a private ledger for specialty coffee bags. It tracks each bag from roast date to empty and answers one question: which bag should you open next?

It runs as a single Cloudflare Worker. Astro and Svelte render the pages, D1 holds the data and R2 keeps nightly backups.

## What it does

- **Queue:** every sealed, open and frozen bag, with how long each has rested and an Up next pick.
- **Rest windows:** optional ready and peak ranges by roast level, a minimum rest per roaster and a per-bag override, so you open a bag when it's ready and not the day it arrives.
- **Freezing:** log freezes and thaws without losing track of rest time.
- **Stats and Rewind:** how fast the stash goes, standout bags and a yearly look back.
- **Price tracking:** optional and off by default (`price_tracking` in Settings).
- **Sign-in:** passkeys, or a one-time link or code by email. Anyone can create an account.

Signed-out visitors get a public preview at `/` with live rest and supply calculators that run in the browser on fictional bags. Help (`/help`) and the changelog (`/changelog`) are public too. Signing in opens the Queue at the same URL.

## Run it locally

You need Node 26 (see `.nvmrc`).

```sh
npm install
npm ci --prefix workers/backup
cp .dev.vars.example .dev.vars
npm run dev
```

With `RP_ID=localhost`, sign-in links print to the console instead of being emailed.

| Command | What it does |
| --- | --- |
| `npm run dev` | Applies pending migrations to the local database, then starts the Astro dev server with `cf dev` |
| `npm run preview` | Builds with `cf build`, then runs the built Worker locally |
| `npm run check` | Generates the binding types from `cloudflare.config.ts`, then syncs Astro and type-checks `.ts`, `.astro` and `.svelte` files with `tsc` |
| `npm test` | Vitest suite |
| `npm run changelog:draft` | Lists commits since the latest changelog entry |

To see the signed-out page while the local auth bypass is on, set `DEV_BYPASS_AUTH` to `0` in `.dev.vars`, restart the server and open the local URL in a signed-out browser.

Local data moved to `.cloudflare/state` and starts empty. Existing local data stays in its old directory. Every `cf d1` command acts on the live database unless you pass `--local`.

## Deploy

GitHub Actions checks, tests and builds every pull request with the [`cf` CLI](https://developers.cloudflare.com/cf/) ([`ci.yml`](.github/workflows/ci.yml)). Pull requests with the `preview` label get their own Cloudflare preview, which is deleted when the pull request closes or loses the label ([`preview.yml`](.github/workflows/preview.yml)). Merging to `main` automatically runs the Deploy workflow ([`deploy.yml`](.github/workflows/deploy.yml)) unless only non-web files (`ios/**`, `docs/**`, `.claude/**`, root `*.md`, `scripts/bag-art/CREDITS.md`) changed. You can also trigger it manually from the Actions tab or with `gh workflow run deploy.yml --ref main`. It runs CI, applies D1 migrations, deploys the `offroast` and `offroast-backup` Workers, then checks that the live site loads. If a Worker's settings were changed in the dashboard, or a gradual rollout is active, it stops before the migrations. It may not notice route or domain changes. Add `-f force=true` to overwrite dashboard changes. To undo a bad deploy, see [docs/incident.md](docs/incident.md#roll-back-a-bad-deploy). The Workers are configured in [`cloudflare.config.ts`](cloudflare.config.ts) and [`workers/backup/cloudflare.config.ts`](workers/backup/cloudflare.config.ts).

The `production` environment needs these secrets:

| Secret | Value |
| --- | --- |
| `OFFROAST_CLOUDFLARE_API_TOKEN` | Workers Scripts Edit, D1 Edit and Workers R2 Storage Read on the account, plus Workers Routes Edit and Zone Read on the domain |
| `APP_DOMAIN` | The Worker's custom domain, such as `coffee.example.com` |
| `OWNER_EMAIL` | The first account's email address when its database is created, also used for backup alerts. Changing it later doesn't change who can sign in |
| `MAIL_FROM` | Sender address for sign-in emails, such as `coffee@example.com` |

The `preview` environment needs its own `CLOUDFLARE_API_TOKEN`, without D1 access. The Cloudflare account ID is set in [`deploy.yml`](.github/workflows/deploy.yml).

Two cron triggers run: a nightly job at 08:00 UTC that writes the backup and prunes deleted records, and hourly push rest reminders at 9 AM in each user's time zone, which are skipped unless APNs is set up.

## API

The Worker serves a bearer-token JSON API at `/api/v1` for a future iOS client. No iOS app exists yet. [docs/ios-api.md](docs/ios-api.md) documents the endpoints.

Set these Worker secrets with `cf workers secrets update NAME --worker offroast`. All but the first are optional:

| Secret | Purpose |
| --- | --- |
| `TURNSTILE_SECRET_KEY` | Checks the Turnstile spam test on the email sign-in form. Without it, email sign-in is refused everywhere but `localhost`. Its site key is `TURNSTILE_SITE_KEY` in `cloudflare.config.ts`, and the widget has to allow the site's domain. Turnstile's test keys don't work, because they don't report the site or form |
| `APPLE_APP_IDS` | Comma-separated `TEAMID.bundle.id` values, served in `/.well-known/apple-app-site-association` so an iOS client can use this domain's passkeys |
| `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_TOPIC` | Turn on push rest reminders. `APNS_KEY` is the `.p8` file's text and `APNS_TOPIC` is the bundle ID |
| `BARK_URL` | Optional Bark push URL (e.g. `https://api.day.app/<key>` or a self-hosted Bark Worker) for count-only operator push alerts. Set on `offroast` and `offroast-backup` |

## Sign-ups

Anyone can create an account on offroast.app. The `signup_mode` setting decides that. It lives in the database, so it changes without a deploy:

| Mode | Who can create an account |
| --- | --- |
| `open` | Anyone with an email address. offroast.app uses this |
| `invite` | Anyone with an invite link |
| `closed` | Nobody. A new database starts this way |

Set `LIVE_ID` to the UUID of the live Worker's `DB` binding. Check it against the latest successful production deploy summary, especially after a restore. To change the mode, verify the account, database ID and SQL in the dry run below before repeating it without `--dry-run`.

```sh
npx cf d1 query "${LIVE_ID:?Set LIVE_ID to the verified database UUID}" --dry-run --sql "INSERT INTO settings (user_id, key, value) VALUES (0, 'signup_mode', 'open') ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value"
```

In `invite` mode, `node scripts/invite.mjs --note "Sam"` prints an invite link and the SQL that adds it. An invite works once and lasts 30 days unless you pass `--uses` or `--days`.

### Email limit

Cloudflare limits how many emails the account can send in a day, and raises the limit over time. A quarter of it is kept for members: once 75% is used, sign-up emails pause until the limit resets, and `/signup` says so. Members' emails can use the rest, within limits that keep one person from using it up (`src/lib/auth/mail-share.ts`):

- An account's first 3 sign-in emails a day, and its first 3 notices of each kind, can use all of it. Later ones stop at 75%.
- An account under 30 days old gets 1 instead of 3 and stops at 90%, and its passkey notices stop at 75%.
- Codes to confirm a new address stop at 75%. Each account’s first warning to an old address per UTC day skips the cutoff. Later warnings stop at 75%.
- The owner's emails skip the shares, but not the hourly and daily limits.

The `offroast-backup` Worker reads the limit every hour and saves it in the database, and the app counts its own emails in between. This needs an `EMAIL_LIMITS_TOKEN` secret on that Worker with only Email Sending Read. It isn't on the app Worker, which is public. Without the token the app assumes 200 a day, and if a check fails it keeps the last known limit.

```sh
npx cf workers secrets update EMAIL_LIMITS_TOKEN --worker offroast-backup
```

## Pausing changes

Set `service_mode` to `read_only` the same way to stop sign-ups and changes to bags, orders and settings. Everyone can still sign in, see their data and manage their account and passkeys. Delete the row to turn changes back on.

To take the whole site down, for example during a restore, set `MAINTENANCE` to `"1"` in `cloudflare.config.ts` and `workers/backup/cloudflare.config.ts` and deploy. It shows a maintenance page and stops the scheduled jobs. It isn't in the database, so a restore can't turn it off.

The `offroast-backup` Worker checks D1, R2 and email use every hour against what Workers Paid includes. It emails the owner at 75% and again at 100%, and at 25% and 50% for Worker requests and CPU time. None of these checks pauses anything, so also set a Workers spending limit.

The same hourly run alerts the owner, at most about once a day each, about 3 or more failed sign-ins in an hour (an hour with 30 or more is sent at the next hourly check, unless the last alert already reported that many), half of the current email quota being used, and a nightly dump that is still missing after 09:00 UTC. The alerts hold counts only. Each new account already sends its own push.

## Cloudflare rules

[`cloudflare/rules.json`](cloudflare/rules.json) holds the zone's firewall and rate limiting rules. Merging or deploying doesn't apply them. Edit the file, not the dashboard, then compare and apply:

```sh
CLOUDFLARE_ZONE_ID=... CLOUDFLARE_API_TOKEN=... node scripts/cloudflare-rules.mjs check
CLOUDFLARE_ZONE_ID=... CLOUDFLARE_API_TOKEN=... node scripts/cloudflare-rules.mjs apply
```

The token needs Zone WAF Edit on this zone, or Read to only check. `apply` never deletes a rule: it stops if Cloudflare has one that isn't in the file. To undo an edit, revert the file and apply again. To remove a rule, delete it in the dashboard as well as the file.

## Backups

Two backups run every night:

- The `offroast-backup` Worker ([`workers/backup`](workers/backup)) saves a full SQL dump of the database to the `offroast-dumps` bucket. Bucket locks keep daily dumps for 35 days and monthly ones for 85, then lifecycle rules delete them; a separate 1-day lifecycle rule on `offsite-manifests/` expires temporary off-site copy manifests if a run stops before cleanup. The app has no access to this bucket. The Worker needs a `D1_EXPORT_TOKEN` secret with D1 Edit, plus Account Analytics Read for the usage check.
- The app Worker writes a JSON backup of the owner's collection to `nightly/` in `offroast-backups`. A lifecycle rule deletes each one after 85 days. The rule must keep that prefix, since bag photos are in the same bucket.

Once a month, the `offroast-backup` Worker also encrypts the first good dump and the photos, then uploads them to a private Backblaze B2 bucket, in case the Cloudflare account is lost. Every night it saves an encrypted list of removed accounts there, so a restore can remove them again. Object Lock keeps each file from being deleted for 85 days, then a lifecycle rule deletes it. The app Worker checks every night that a recent, locked copy and list are there, and emails the owner if not. These settings turn it on, and setting `OFFSITE` to `"0"` in both files turns it off:

| Where | Name | What it is |
| --- | --- | --- |
| Both `cloudflare.config.ts` files | `OFFSITE`, `B2_BUCKET_ID` | `"1"` to turn it on, and the bucket |
| `workers/backup/cloudflare.config.ts` | `OFFSITE_RECIPIENT`, `B2_UPLOAD_KEY_ID` | The public key (`age1pq1...`) and the upload key's ID |
| `cloudflare.config.ts` | `B2_CHECK_KEY_ID` | The check key's ID |
| Secret in `offroast-backup` | `B2_UPLOAD_KEY` | A key with only `writeFiles` |
| Secret in `offroast` | `B2_CHECK_KEY` | A key with only `listFiles` and `readFileRetentions` |

Both Workers refuse a key that can do anything else, or that reaches another bucket. Backblaze's own "Write Only" keys can also extend locks, so make these through its API.

The privacy page promises that anything removed from the app is gone from backups within 90 days. R2 usually deletes expired files within a day but doesn't guarantee it, so 85 leaves some room. Keep every backup under that limit.

When an account is purged, the app first saves a file under `ledger/purged/` in `offroast-backups`, named by a hash of the account's random ID and holding only the date. A restore uses this list to delete the account again. The nightly job removes entries after 100 days, once every backup that could hold the account has expired.

[docs/restore.md](docs/restore.md) has the restore steps.

## Project notes

- [`DESIGN.md`](DESIGN.md) is the design system: colors, type and components.
- [`AGENTS.md`](AGENTS.md) covers repo conventions, previews and the changelog rule.
- User-facing release notes live in [`src/data/changelog.ts`](src/data/changelog.ts). Only changes a member would want to know about go in. CI asks `feat` PRs for an entry, and the `no-changelog` label skips it.
