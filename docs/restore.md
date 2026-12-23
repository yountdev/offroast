# Restore a backup

There are two kinds of backup. Restore the whole database unless you only need the owner's collection.

If the Cloudflare account is gone, use the encrypted monthly copy in the private `offroast-offsite-backups` repository.
Its README covers downloading and decrypting it, which needs the private key, and putting the photos back. Then follow the
steps below from "From a dump", and read "From the off-site copy" first. It's the only backup with photos.

## Restore the whole database

The `offroast-backup` Worker saves the whole database every night at 07:30 UTC, including passkeys and sessions, as
`daily/YYYY-MM-DD.sql.gz` in the `offroast-dumps` bucket. The first run each month also saves `monthly/YYYY-MM.sql.gz`.
Time Travel can also put the live database back to any minute in the last 30 days.

Both bring back signed-out devices, removed passkeys, old email addresses and deleted accounts, so the site stays in
maintenance until step 5 has cleaned them up.

Work in the folder for production exports:

```sh
mkdir -p -m 700 ~/offroast-exports
export X=~/offroast-exports
export CLOUDFLARE_ACCOUNT_ID=...   # in .github/workflows/deploy.yml
```

### 1. Turn on maintenance

Set `MAINTENANCE` to `"1"` in `wrangler.jsonc` and `workers/backup/wrangler.jsonc`, then merge and deploy. Everyone sees a
maintenance page, and the scheduled jobs in both Workers stop. That includes the nightly dump, so a half-finished restore is never saved.

In a hurry, change the variable on both Workers in the Cloudflare dashboard first. The next deploy goes back to what
the files say, so change them too.

### 2. Save the current database and the purge list

The export has email changes, removed passkeys and account deletions from after the backup:

```sh
npx wrangler d1 export offroast --remote --config wrangler.jsonc --output $X/before.sql
```

If it can't be read, carry on without it. The purge list has every account deleted in the last 100 days:

```sh
cf r2 objects list --bucket-name offroast-backups --prefix ledger/purged/ --per-page 1000 > $X/purged.json 2>&1
```

### 3. Restore

**With Time Travel**, which replaces the live database in place. Write down the bookmark it prints, since it undoes the restore:

```sh
npx wrangler d1 time-travel restore offroast --config wrangler.jsonc --timestamp 2027-01-15T06:00:00Z
```

Then run the Deploy workflow again on `main`, in case the database is now older than the code. It runs any missing migrations.

**From a dump**, into a new database:

1. Download and unpack it. Then reorder it, because D1 can't import its own export as it is: some rows load before the
   tables they reference exist.

   ```sh
   npx wrangler r2 object get offroast-dumps/daily/2027-01-15.sql.gz --remote --file $X/dump.sql.gz
   gunzip $X/dump.sql.gz
   node scripts/restore/reorder-dump.mjs $X/dump.sql > $X/restore.sql
   ```

2. Make a new, empty database and load the dump. Don't run migrations first, since the dump includes the tables:

   ```sh
   npx wrangler d1 create offroast-restored
   npx wrangler d1 execute offroast-restored --remote --file $X/restore.sql
   ```

3. Set the `DB` binding's `database_name` and `database_id` in `wrangler.jsonc`, and `database_id` and `DATABASE_ID` in
   `workers/backup/wrangler.jsonc`, to the new database. Leave `MAINTENANCE` at `"1"`. Merge and deploy, which also runs any
   migrations the dump is missing.

### 4. Work out the cleanup

Export the restored database, now that its migrations have run. Use `offroast` instead of `offroast-restored` after Time Travel:

```sh
npx wrangler d1 export offroast-restored --remote --config wrangler.jsonc --output $X/restored.sql
node scripts/restore/scrub.mjs $X/restored.sql --before $X/before.sql --purged $X/purged.json > $X/scrub.sql
```

Without `before.sql`, use `--no-before`. The script tries the cleanup on a local copy and changes nothing in Cloudflare. The SQL:

- signs everyone out, and clears unused sign-in links and codes
- deletes accounts on the purge list, with their data
- carries over current email addresses, removed passkeys, and account deletions asked for or canceled since the backup.
  With `--no-before` it can't, so accounts waiting to be deleted get 7 more days, in case one was canceled

Read what it prints. Sort out every `CHECK` line, and keep the `TELL` lines for the email to members. It names accounts by
id, never by address.

One `CHECK` needs a decision: a restored account that's missing from `before.sql` and isn't on the purge list. Either it was
deleted before the list existed (December 2026), or the failure you're recovering from lost it. To delete it, run the script again with
`--delete` and its id.

### 5. Clean up and check

Read `scrub.sql`, then run it:

```sh
npx wrangler d1 execute offroast-restored --remote --config wrangler.jsonc --file $X/scrub.sql
```

Export the database again and run step 4 on the new file. It should find nothing left to clear, delete or carry over. Then check the counts:

```sh
npx wrangler d1 execute offroast-restored --remote --config wrangler.jsonc --command "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM bags) AS bags, (SELECT count(*) FROM sessions) AS sessions"
```

### 6. Reopen

Set `MAINTENANCE` back to `"0"` in both files, then merge and deploy. Sign in, open a bag with a photo, and check that the next
nightly dump is saved.

Email members about anything on the `TELL` lines. Delete everything in `~/offroast-exports`, since it holds sign-in data. After restoring a dump,
delete the old database within 90 days, since it holds members' data too.

### From the off-site copy

If the Cloudflare account is gone, there's no `before.sql`, and the purge list is the one saved with the photos. Unpack them into `$X/photos`,
and in step 4 run this before uploading them:

```sh
node scripts/restore/scrub.mjs $X/restored.sql --no-before --purged $X/photos/ledger/purged --photos $X/photos > $X/scrub.sql
```

`--photos` deletes unpacked photos that no bag uses, so a deleted account's photos aren't uploaded again. Accounts deleted after the copy was
made aren't on its list, and nothing else records them.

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

On December 23, 2026 the cleanup in step 4 was tried on local databases with made-up accounts: one purged, one with a changed
email and a removed passkey, and one waiting to be deleted. It hasn't been run on a real restore yet.
