# Restore a backup

There are two kinds of backup. Use the SQL dump unless you only need the collection.

If the Cloudflare account is gone, use the encrypted monthly copy in the private `offroast-offsite-backups` repository.
Its README covers downloading and decrypting it, which needs the private key, and putting the photos back. Then continue
here from step 2. It's the only backup with photos.

## From a SQL dump

The `offroast-backup` Worker saves the whole database every night at 07:30 UTC, including passkeys and sessions, as
`daily/YYYY-MM-DD.sql.gz` in the `offroast-dumps` bucket. The first run each month also saves `monthly/YYYY-MM.sql.gz`.

1. Download and unpack the dump:

   ```sh
   npx wrangler r2 object get offroast-dumps/daily/2027-01-15.sql.gz --remote --file dump.sql.gz
   gunzip dump.sql.gz
   ```

2. Reorder it. D1 can't import its own export as it is, because some rows load before the tables they reference exist:

   ```sh
   node scripts/restore/reorder-dump.mjs dump.sql > restore.sql
   ```

3. Make a new, empty database and load the dump. Don't run migrations first, since the dump includes the tables:

   ```sh
   npx wrangler d1 create offroast-restored
   npx wrangler d1 execute offroast-restored --remote --file restore.sql
   ```

4. Set the `DB` binding's `database_name` and `database_id` in `wrangler.jsonc`, and `database_id` and
   `DATABASE_ID` in `workers/backup/wrangler.jsonc`, to the new database. Then commit and push. If the dump is older than the code, that deploy also runs the
   migrations it's missing.

5. Delete accounts again if they were deleted after the dump was made. The dump brings them back, and the
   privacy page promises they're gone. List the accounts in both databases:

   ```sh
   npx wrangler d1 execute offroast-restored --remote --command "SELECT id, hex(webauthn_user_id) AS key FROM users"
   npx wrangler d1 execute offroast --remote --command "SELECT id, hex(webauthn_user_id) AS key FROM users"
   ```

   Compare the `key` column, since a new account can reuse an old `id`. For each restored account that's missing from the old database,
   set its deletion date. The nightly job then removes its data:

   ```sh
   npx wrangler d1 execute offroast-restored --remote --command "UPDATE users SET deleting_at = '2027-01-15T00:00:00.000Z' WHERE id IN (12, 34)"
   ```

   If the old database is gone, nothing lists those accounts, so restore the newest dump you have.

The files hold sign-in data. Delete them from your computer when you're done. Delete the old database within 90 days, since it holds
members' data too.

## From a JSON backup

Every night at 3 AM Eastern (08:00 UTC) the Worker writes the whole collection to R2 as
`nightly/offroast-YYYY-MM-DD.json` in the `offroast-backups` bucket. Export JSON in Settings
gives the same file on demand.

A backup holds bags, roasters, origins, tags, freezes, orders, subscriptions and settings. It does not hold
passkeys or sessions, so after a restore you sign in with the email link and add your passkey again.

Restore into a new database and switch the Worker to it. The old database stays untouched until
you delete it.

1. Download the backup you want:

   ```sh
   npx wrangler r2 object get offroast-backups/nightly/offroast-2026-12-11.json --remote --file backup.json
   ```

2. Turn it into SQL:

   ```sh
   node scripts/restore/backup-to-sql.mjs backup.json > restore.sql
   ```

3. Make a new database and note the `database_id` it prints:

   ```sh
   npx wrangler d1 create offroast-restored
   ```

4. In `wrangler.jsonc`, set the `DB` binding's `database_name` and `database_id` to the new database.
   Set `database_id` and `DATABASE_ID` in `workers/backup/wrangler.jsonc` to the same ID, so the nightly dumps follow it.

5. Create the tables, then load the backup:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   npx wrangler d1 execute DB --remote --file restore.sql
   ```

   The migrations give your account a placeholder address. Set the one you sign in with, or no email will arrive:

   ```sh
   npx wrangler d1 execute DB --remote --command "UPDATE users SET email = 'you@example.com' WHERE id = 1"
   ```

6. Check the counts against the backup (`jq '.bags | length' backup.json`):

   ```sh
   npx wrangler d1 execute DB --remote --command "SELECT state, count(*) FROM bags GROUP BY state"
   ```

7. Commit both files and push. The deploy points the Worker at the restored database.

8. Sign in with the email link and add your passkey again in Settings.

Once everything looks right, delete the old database in the Cloudflare dashboard.

## Practice run

On Dec 10, 2026 the live data went through this path into a scratch database: 76 bags, 410 tag
links, 25 freezes and every other table came back identical, and the scratch database was deleted.
