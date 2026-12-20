# offroast

If `AGENTS.local.md` exists in the repo root, read it too. It holds private notes and is never committed.

- **Price tracking:** behind the `price_tracking` setting and off by default. It must stay entirely optional.
- **Cloudflare:** prod is the `coffee-tracker` Worker with D1 `coffee-tracker` and R2 `coffee-tracker-backups`, deployed by GitHub Actions on pushes to `main`.
    - To deploy a preview: `npm run build`, patch `dist/server/wrangler.json` (name, D1, R2, vars, workers_dev; no routes, crons or send_email), then run wrangler with `--config dist/server/wrangler.json`.
    - Always pass an explicit `--config` and database name to wrangler, and dry-run first. Without `--config`, a migration once went to prod D1 by mistake.
- **Design:** use the impeccable skill for UI design and polish work. Its project config is `.impeccable/`, and the design system is `DESIGN.md`.
- **Changelog:** any PR with a user-facing change (`feat` or a visible `fix`) adds or extends an entry in `src/data/changelog.ts` in the same PR. Skip it only for internal work (refactor, chore, tests, docs). One entry per date: if today already has one, extend it (max 3 highlights, the rest go in `improvements`). A test enforces this. Run `/humanizer` on any new or edited changelog text before committing. Keep the wording general and short: say what got better for the user, not how it works or every tweak along the way (for example, "The homepage demo is more interactive and easier to follow."). Polish on one area, like the landing page, gets one broad line, not a line per change.
- **Merging:** always squash-merge PRs so `main` stays clean. User-facing release notes are curated in `src/data/changelog.ts` (run `npm run changelog:draft` to list commits since the latest entry).
