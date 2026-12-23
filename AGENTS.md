# offroast

If `AGENTS.local.md` exists in the repo root, read it too. It holds private notes and is never committed.

- **Price tracking:** behind the `price_tracking` setting and off by default. It must stay entirely optional.
- **Cloudflare:** prod is the `offroast` Worker with D1 `offroast` and R2 `offroast-backups`, deployed by GitHub Actions on pushes to `main`.
    - To deploy a preview: `npm run build`, patch `dist/server/wrangler.json` (name, D1, R2, vars, workers_dev; no routes, crons or send_email), then run wrangler with `--config dist/server/wrangler.json`.
    - Always pass an explicit `--config` and database name to wrangler, and dry-run first. Without `--config`, a migration once went to prod D1 by mistake.
- **Production exports:** save anything exported from production (database dumps, JSON backups, query results with member data, photos) in `~/offroast-exports`, made with `mkdir -p -m 700 ~/offroast-exports`. Never put it in the repo, a temp folder or Downloads. Delete it in the same session, along with any files made from it, and check that the folder is empty before you finish.
- **Design:** use the impeccable skill for UI design and polish work. Its project config is `.impeccable/`, and the design system is `DESIGN.md`.
- **Changelog:** most PRs don't belong in `src/data/changelog.ts`. Leave it alone unless a member would want to know, and when unsure, leave it out.
    - **Add:** something new they can do ("Restore deleted bags"), a change to how something they use works ("Finished bags are now in History"), a change to their data or privacy ("Location details are removed from photos"), or a fix for a problem they probably ran into ("Tasting notes stay in order").
    - **Skip:** sign-up limits, search indexing, visual polish ("The logo is sharper"), spam hints, legal page formatting and anything behind the scenes. Label a skipped `feat` PR `no-changelog`, or CI fails.
    - **When adding:** use the same PR, with one entry per date (extend today's if there is one) and at most 3 highlights. Say what got better in one short, general line, not how it works. Run `/humanizer` on the text before committing.
- **Merging:** always squash-merge PRs so `main` stays clean. User-facing release notes are curated in `src/data/changelog.ts` (`npm run changelog:draft` lists commits since the latest entry, and most won't need one).
