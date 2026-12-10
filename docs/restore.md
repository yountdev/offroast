# Restore a backup

Every night at 3 AM Eastern (08:00 UTC) the Worker writes the whole collection to R2 as
`nightly/coffee-tracker-YYYY-MM-DD.json` in the `coffee-tracker-backups` bucket. Export JSON in Settings
gives the same file on demand.

A backup holds bags, roasters, origins, sources, tags, freezes and settings. It does not hold
passkeys or sessions, so after a restore you sign in with the email link and add your passkey again.

Restore into a new database and switch the Worker to it. The old database stays untouched until
you delete it.

1. Download the backup you want:

   ```sh
   npx wrangler r2 object get coffee-tracker-backups/nightly/coffee-tracker-2026-12-11.json --remote --file backup.json
   ```

2. Turn it into SQL:

   ```sh
   node scripts/restore/backup-to-sql.mjs backup.json > restore.sql
   ```

3. Make a new database and note the `database_id` it prints:

   ```sh
   npx wrangler d1 create coffee-tracker-restored
   ```

4. In `wrangler.jsonc`, set the `DB` binding's `database_name` and `database_id` to the new database.

5. Create the tables, then load the backup:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   npx wrangler d1 execute DB --remote --file restore.sql
   ```

6. Check the counts against the backup (`jq '.bags | length' backup.json`):

   ```sh
   npx wrangler d1 execute DB --remote --command "SELECT state, count(*) FROM bags GROUP BY state"
   ```

7. Commit `wrangler.jsonc` and push. The deploy points the Worker at the restored database.

8. Sign in with the email link and add your passkey again in Settings.

Once everything looks right, delete the old database in the Cloudflare dashboard.

## Practice run

On Dec 10, 2026 the live data went through this path into a scratch database: 76 bags, 410 tag
links, 25 freezes and every other table came back identical, and the scratch database was deleted.
