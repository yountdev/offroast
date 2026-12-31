# offroast

If `AGENTS.local.md` exists in the repo root, read it too. It holds private notes and is never committed.

- **Price tracking:** behind the `price_tracking` setting and off by default. It must stay entirely optional.
- **Cloudflare:** prod is the `offroast` Worker with D1 `offroast` and R2 `offroast-backups`, deployed automatically by the Deploy workflow in GitHub Actions on push to `main` (ignoring `ios/**`, `docs/**`, `.claude/**`, `*.md`, and `scripts/bag-art/CREDITS.md`). Use only the `cf` CLI. The Workers are configured in `cloudflare.config.ts` and `workers/backup/cloudflare.config.ts` (its own package: `npm ci --prefix workers/backup`).
    - Merging to `main` runs CI and deploys automatically. Manual runs (`gh workflow run deploy.yml --ref main`) are still available when needed (for example, to pass `-f force=true`).
    - Only one deploy runs at a time (`concurrency: deploy-production`, `cancel-in-progress: false`).
    - A deploy stops before migrations if a Worker's settings were changed in the dashboard or a gradual rollout is active. Route and domain changes may not be caught. Show the user what differs. The difference it prints can be only a reordered cron and a missing `database_name`, which don't matter. Use `-f force=true` only when they say to overwrite it.
    - Look commands up with `cf cli search` and `--help`, and run them with `--dry-run` first.
    - `cf d1` commands take a database ID and act on the remote database unless given `--local`. The production ID is in `cloudflare.config.ts`, so pass `--local` for anything that isn't meant for prod. A migration once went to prod D1 by mistake.
    - CI deploys a PR preview, with sample data and no D1 or R2, only when the PR has the `preview` label (and again on each push while it has it), and deletes it when the PR closes. Don't add the label yourself; the user adds it to the PRs they want to see. For a manual preview, only when asked, check out the PR head and set `PR` to its number. Run `PREVIEW_PR="${PR:?Set PR to the pull request number}" PREVIEW_SHA="$(git rev-parse --short HEAD)" npx cf previews deploy --preview-name "pr-$PR"`. Astro needs `PREVIEW_PR` at build time to include the sample app and block indexing.
- **Production exports:** save anything exported from production (database dumps, JSON backups, query results with member data, photos) in `~/offroast-exports`, made with `mkdir -p -m 700 ~/offroast-exports`. Never put it in the repo, a temp folder or Downloads. Delete it in the same session, along with any files made from it, and check that the folder is empty before you finish.
- **Design:** use the impeccable skill for UI design and polish work. Its project config is `.impeccable/`, and the design system is `DESIGN.md`.
- **iOS app:** the SwiftUI app is in `ios/` (see `ios/README.md`). For its UI, follow the `mobile-ios-design` skill in `.claude/skills/mobile-ios-design/` (Liquid Glass HIG, SwiftUI for iOS 27.3, Swift 6.4).
- **Changelog:** most PRs don't belong in `src/data/changelog.ts`. Leave it alone unless a member would want to know, and when unsure, leave it out.
    - **Add:** something new they can do ("Restore deleted bags"), a change to how something they use works ("Finished bags are now in History"), a change to their data or privacy ("Location details are removed from photos"), or a fix for a problem they probably ran into ("Tasting notes stay in order").
    - **Skip:** sign-up limits, search indexing, visual polish ("The logo is sharper"), spam hints, legal page formatting and anything behind the scenes. Label a skipped `feat` PR `no-changelog`, or CI fails.
    - **When adding:** use the same PR, with one entry per date (extend today's if there is one) and at most 3 highlights. Say what got better in one short, general line, not how it works. Run `/humanizer` on the text before committing.
- **Verification:** run all blocking CI checks locally before pushing using Node 26 (`.nvmrc`) with dependencies installed via `npm ci` and `npm ci --prefix workers/backup`. Lefthook installs local `pre-commit` (Biome on staged files) and `commit-msg` (Conventional Commits) hooks via `npm install` (`prepare`).
    - `node scripts/check-commits.mjs origin/main..HEAD` — checks Conventional Commits (requires an explicit `<base>..<head>` range).
    - `npm run lint` — runs Biome lint (`.ts`, `.js`, `.mjs`, `.json`, and `.css`, including `workers/backup/`). Lint warnings fail CI.
    - `npm run format:check` — checks Biome formatting (`npm run format` to auto-format).
    - `npm run lint:unused` — checks for unused files, exports, and dependencies (`knip --strict`).
    - `npm run check` — generates Cloudflare Worker types and runs `tsc` with the Astro and Svelte content mappers (type-checks `.astro` and `.svelte` templates).
    - `npm run build` — builds the production bundle (run without `PREVIEW_PR` set).
    - `node scripts/check-live-build.mjs` — verifies the production build has no preview code or `X-Robots-Tag` headers.
    - `PREVIEW_PR=1 PREVIEW_SHA=0000000 npm run build && node scripts/check-preview-build.mjs` — builds the preview bundle and verifies its declared Worker WASM module(s) exist in `bundle/` and `_headers` has `X-Robots-Tag: noindex, nofollow`.
    - `npm run test:coverage` — runs all test projects and enforces the `vitest.config.ts` coverage thresholds (85% lines, 80% statements, 83% functions, 72% branches). For fast targeted runs without coverage, use `npm test`, `npm test -- --project server`, `ui`, or `astro`, or `npx vitest run --project server --shard=1/3` to match a single CI server shard.
    - `npm run test:e2e` — runs Playwright end-to-end tests (`pretest:e2e` runs `npm run build` automatically). First-time setup requires `npx playwright install chromium` (plus `npx playwright install-deps chromium` on Linux), or set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` (falls back to `/usr/bin/google-chrome` when bundled Chromium is absent).
- **Merging:** always squash-merge PRs so `main` stays clean. User-facing release notes are curated in `src/data/changelog.ts` (`npm run changelog:draft` lists commits since the latest entry, and most won't need one).
