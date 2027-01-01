# Native client API (v1)

Backend API for a future native iOS client. There is no iOS app yet; this document covers the server endpoints already in place.

Everything lives under `/api/v1` and speaks plain JSON. It runs the same handlers as the web app's actions, so field names and rules match `src/shared/schemas.ts`. Breaking changes get a new prefix (`/api/v2`); new fields can appear in v1 at any time, so decode leniently.

## Auth

Send `Authorization: Bearer <token>` on every request except the sign-in routes. Tokens last 90 days from last use. The API never reads the web session cookie, and a cookie session can't be used as a token.

Passkey (needs `APPLE_APP_IDS` and Associated Domains `webcredentials:<domain>` in the client):

1. `POST /auth/passkey/options` returns WebAuthn request options.
2. Run them through `ASAuthorizationPlatformPublicKeyCredentialProvider`.
3. `POST /auth/passkey` with `{ "response": <AuthenticationResponseJSON>, "device": "Matt's iPhone" }` returns `201 { token, expires_at }`.

Email code (no cookie, no link to open; off with a 404 until `APPLE_APP_IDS` is set):

1. `POST /auth/email` with `{ "email": "..." }` returns `{ request }`. Every address gets one, but only addresses with an account get an email. To create an account, see below.
2. `POST /auth/email/verify` with `{ request, code, device?, time_zone? }` returns `201 { token, expires_at }`.

Sign-up (also needs `APPLE_APP_IDS`):

1. `GET /auth/signup` returns `{ mode, paused, paused_until, site_key }`. `mode` is `open`, `invite` or `closed`; offer sign-up unless it's `closed`. While `paused`, sign-ups fail until `paused_until` (null if unknown). `site_key` is for the spam check, and is null when the server has none.
2. Show the terms (`/terms`) and privacy (`/privacy`) links, saying that continuing accepts the terms.
3. Run Turnstile with `site_key` and `action: "sign-in"` in a web view whose base URL is the site's origin. Each token works once.
4. `POST /auth/email` with `{ email, signup: true, turnstile_token, invite? }` returns `{ request }`, whether or not the address can have an account. A failed spam check is `403 FORBIDDEN`, and paused sign-ups are `503 SERVICE_UNAVAILABLE`. An address that already has an account gets a sign-in code.
5. Verify the code as above. The account is created then.

Also: `GET /auth/session`, `POST /auth/signout` (ends the token and its devices), `GET /auth/passkeys`, `POST /auth/passkeys/options` and `POST /auth/passkeys` (`{ name, response }`) to add a passkey from a client. Adding one needs a token from the last 15 minutes: on 403 `FORBIDDEN`, sign in again and retry with the new token.

## Account

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/account` | `{ email, time_zone, deleting_at, has_orders, sessions, activity }` |
| PATCH | `/account` | `{ time_zone }`, an IANA name. Apps send the device's whenever it differs; there is no picker |
| POST | `/account/email` | `{ email }`. Sends a code to the new address. Recent sign-in |
| POST | `/account/email/verify` | `{ code }`, from the same session. Signs out the others |
| DELETE | `/account/sessions/:id` | Signs out one device |
| DELETE | `/account` | `{ email }`, the account's own, to confirm. Recent sign-in. Ends every session and returns `{ deleting_at }` |
| POST | `/account/keep` | Cancels the deletion |

Routes marked "Recent sign-in" need a token from the last 15 minutes. On 403 `FORBIDDEN`, sign in again and retry with the new token.

A deleted account can be kept for 7 days. Signing in during that time works, but every route except `GET /account`, `POST /account/keep` and `POST /auth/signout` answers 403 until it's kept.

## Dates

Send `X-Client-Date: YYYY-MM-DD` with the client's local date. It fills in `today` (days rested, freeze dates) wherever the body or query doesn't give one. Without it the server uses the account's time zone.

## Routes

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/bags` | Query: `state`, `caffeine`, `roaster`, `tag` |
| POST | `/bags` | `201` with the bag |
| GET, PATCH, DELETE | `/bags/:id` | |
| GET | `/deleted-bags` | Deleted in the last 30 days |
| POST | `/deleted-bags/:id/restore` | Uses the id from `/deleted-bags`, not the bag's |
| POST | `/bags/:id/freeze` | `{ mode?: "bag" \| "doses" }` |
| POST | `/bags/:id/thaw` | `{ state?: "sealed" \| "open" \| "empty" }`. Thaws into that state in one step and returns the earlier state and dates as `previous` |
| PATCH, DELETE | `/freezes/:id` | |
| GET, POST | `/bags/:id/notes` | Newest first. POST takes `{ body }`, plain text up to 5,000 characters (the site shows simple markdown in it as formatting), and answers `201` with the note. A bag holds 100 |
| PATCH, DELETE | `/notes/:id` | `{ body }`. Editing keeps `created_at` |
| GET, PUT, DELETE | `/bags/:id/image` | PUT takes raw bytes with the image's `Content-Type`, up to 5 MB. GET is `no-cache` with an `ETag`; send `If-None-Match` for a `304` |
| GET | `/bags/:id/image/candidates` | Photos found on the product page |
| POST | `/bags/:id/image/url` | `{ imageUrl }` |
| POST | `/bags/:id/image/refresh` | Re-scrape the product page |
| GET | `/options` | Roasters, origins, tags. Only saved ones: the common origins, processes and varieties the web form suggests are in `src/shared/starter-options.ts`, and a suggestion is saved by sending its name on a bag |
| PATCH, DELETE | `/options/:table/:id` | PATCH takes `name`, and `family` for tasting notes. See Note families |
| POST | `/options/:table/:id/merge` | `{ into }` |
| POST | `/options/undo-merge` | |
| GET | `/stats` | |
| GET, PATCH | `/settings` | |
| GET, PATCH | `/settings/rest` | |
| POST | `/settings/rest/reset` | |
| PUT | `/settings/rest/enabled` | `{ enabled }` |
| PUT | `/roasters/:id/rest` | `{ rest_min_days }` |
| GET | `/orders`, `/subscriptions` | |
| POST | `/orders` | `201` with `{ id }`. For an order with no bags yet; `POST /bags` can also create one |
| GET | `/spend?year=` | `{ years, spend }`, the website's spending summary. Without `year`: this one, else the latest with orders |
| GET, PATCH, DELETE | `/orders/:id` | |
| POST | `/subscriptions` | |
| PATCH, DELETE | `/subscriptions/:id` | |
| POST | `/devices` | `{ token: <hex>, environment: "sandbox" \| "production" }` |
| DELETE | `/devices/:token` | |
| GET | `/changes?since=<cursor>` | See below |
| GET | `/export` | The website's JSON download. Optional repeated `include` and `state`, and `from` and `to` roast dates. Recent sign-in |
| POST | `/restore` | Preview (`{ backup, preview: true }`) or merge (`{ backup, reviewed, choices? }`) a JSON backup up to 5 MB. Merge requires recent sign-in and returns `409 REVIEW_STALE` if the account changed since preview |

Uploads are raw bytes, not multipart: Astro refuses form posts that have no `Origin`, and URLSession sends none. HEIC is refused with `415`, since most browsers can't show it; convert to JPEG first (`UIImage.jpegData`).

## Note families

A tasting note's `family` is one of the values below, or null. The value is only an identifier, not the color to show.

| `family` | Name |
| --- | --- |
| `pink` | Floral |
| `red` | Red fruit |
| `yellow` | Citrus |
| `stone` | Stone fruit |
| `tropical` | Tropical fruit |
| `green_fruit` | Green fruit |
| `green` | Tea & herbal |
| `purple` | Dark fruit |
| `brown` | Cocoa & spice |
| `sweet` | Sugar |

More can be added, so show one you don't know as no family. `blue` was Tea, which is now part of Tea & herbal. `orange` was Orchard fruit, which is split up by the note's name: a peach goes to `stone` and a pear to `green_fruit`. The API never sends either one, and saves the family that replaced it.

A note gets a family when a bag first uses it, if the server knows its name (`src/shared/note-families.ts`). A PATCH can change or clear it, and it stays that way.

## Errors

Any failure looks like `{ "error": { "code", "message", "issues"? } }`. Codes: `BAD_REQUEST` (400, `issues` holds the validation details), `UNAUTHORIZED` (401, sign in again), `FORBIDDEN` (403, needs a recent sign-in, or the account is being deleted), `NOT_FOUND` (404), `METHOD_NOT_ALLOWED` (405), `CONFLICT` (409), `REVIEW_STALE` (409, account changed since restore preview), `PAYLOAD_TOO_LARGE` (413, over 5 MB for a photo or backup, or 64 KB for most JSON), `UNSUPPORTED_MEDIA_TYPE` (415), `TOO_MANY_REQUESTS` (429, try later; one network can ask for 5 emails a minute), `SERVICE_UNAVAILABLE` (503, read-only, down for maintenance or out of emails for now), `INTERNAL_SERVER_ERROR` (500). `message` is written for people and is fine to show.

## Sync

`GET /changes` returns raw table rows for a local mirror:

```json
{ "cursor": "2026-12-14T16:03:26.074Z", "full": true, "changes": { "bags": [], "bag_notes": [], "freezes": [], "bag_tags": [], "tags": [], "roasters": [], "origins": [], "sellers": [], "subscriptions": [], "orders": [], "settings": [] }, "deleted": [{ "table": "bags", "key": "12", "deleted_at": "..." }] }
```

Store `cursor` and send it back as `since`. With `full: true` (first sync, or a cursor older than 90 days) replace the local copy; otherwise upsert the rows and delete each `deleted` entry. Rows changed exactly at the cursor come back again on the next sync, so apply changes as upserts. Keys are the row id, `bag_id:tag_id` for `bag_tags` and `key` for `settings`. `bag_tags.position` is a tasting note's place on its bag, lowest first, and null for processing and varieties. Moving a note sends its bag's note rows again. Notes are in `bag_notes`, not on the bag. Skip any table you don't know, here and in `deleted`, since new ones can be added. Rows are stored data only: computed fields such as rest stage come from `/bags`. Writes still go through the routes above, so a client needs a connection to change anything.

## Push

`POST /devices` after `registerForRemoteNotifications`. At 9 AM in the account's time zone, the Worker sends one reminder per bag when a sealed bag is ready to open, when a sealed bag reaches its peak (open or freeze it), and when a sealed or open bag passes its peak. More than three on one day arrive as one summary. Alerts carry `bag_id` and `kind` next to `aps`. Push stays off until all four `APNS_*` secrets are set.
