# offroast

If `AGENTS.local.md` exists in the repo root, read it too. It holds private notes and is never committed.

- **Price tracking:** behind the `price_tracking` setting and off by default. It must stay entirely optional.
- **Cloudflare:** prod is the `coffee-tracker` Worker with D1 `coffee-tracker` and R2 `coffee-tracker-backups`, deployed by GitHub Actions on pushes to `main`.
    - To deploy a preview: `npm run build`, patch `dist/server/wrangler.json` (name, D1, R2, vars, workers_dev; no routes, crons or send_email), then run wrangler with `--config dist/server/wrangler.json`.
    - Always pass an explicit `--config` and database name to wrangler, and dry-run first. Without `--config`, a migration once went to prod D1 by mistake.
- **Design:** use the impeccable skill for UI design and polish work. Its project config is `.impeccable/`, and the design system is `DESIGN.md`.
- **Merging:** always squash-merge PRs. The changelog is built from `main`'s commit history, so one PR must be one commit, titled in user-facing words (`feat: add a changelog`, not what changed in the code).
