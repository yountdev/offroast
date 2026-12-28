# Restore a backup

There are two kinds of backup. Restore the whole database unless you only need the owner's collection.

If the Cloudflare account is gone, use the newest encrypted monthly copy. It's the only backup with photos, and opening it needs the private key.
It's at Backblaze. See "Open a copy from Backblaze". **Copies there still delete themselves after 85 days, so download the newest one right away.**

In the new Cloudflare account, first make the two buckets with the same settings. Both Workers need them to deploy, and the photos need
`offroast-backups`. Set `CLOUDFLARE_ACCOUNT_ID` to the new account, then:

```sh
cf r2 buckets create --name offroast-backups --location-hint enam
cf r2 buckets create --name offroast-dumps --location-hint enam
```

Each `replace` writes the entire rule set. These commands are for new buckets. For an existing bucket, read its rules first and preserve any others you need. Ages are in seconds.

```sh
cf r2 buckets lifecycle replace offroast-backups --rules '[
  {"id":"expire-nightly-85d","enabled":true,"conditions":{"prefix":"nightly/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":7344000}}}
]'
cf r2 buckets lifecycle replace offroast-dumps --rules '[
  {"id":"expire-daily-35d","enabled":true,"conditions":{"prefix":"daily/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":3024000}}},
  {"id":"expire-monthly-85d","enabled":true,"conditions":{"prefix":"monthly/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":7344000}}},
  {"id":"expire-offsite-manifests-7d","enabled":true,"conditions":{"prefix":"offsite-manifests/"},"deleteObjectsTransition":{"condition":{"type":"Age","maxAge":604800}}}
]'
cf r2 buckets locks replace offroast-dumps --rules '[
  {"id":"keep-daily-35d","enabled":true,"prefix":"daily/","condition":{"type":"Age","maxAgeSeconds":3024000}},
  {"id":"keep-monthly-85d","enabled":true,"prefix":"monthly/","condition":{"type":"Age","maxAgeSeconds":7344000}}
]'
```

Leave public access off on both. Check them with `cf r2 buckets lifecycle get NAME` and `cf r2 buckets locks get NAME`. **Keep the
prefixes exactly as they are:** the bag photos share `offroast-backups`, and a rule without one would delete them. Put the new account's
ID in `accountId` in both Worker configs, in `ACCOUNT_ID` in `workers/backup/cloudflare.config.ts` and in the deploy workflow.

Then merge `MAINTENANCE` as `"1"` in `cloudflare.config.ts` and `workers/backup/cloudflare.config.ts`. Don't deploy yet, since there's
no database. Set up the exports folder below, run the check at the start of step 3, then follow the steps from
"From a dump", along with "From the off-site copy".

## Restore the whole database

The `offroast-backup` Worker saves the whole database every night at 07:30 UTC, including passkeys and sessions, as
`daily/YYYY-MM-DD.sql.gz` in the `offroast-dumps` bucket. The first run each month also saves `monthly/YYYY-MM.sql.gz`.
Time Travel can also put the live database back to any minute in the last 30 days.

Both bring back signed-out devices, removed passkeys, old email addresses and deleted accounts, so the site stays in
maintenance until step 5 has cleaned them up.

Run commands from the repo root. Check `cf auth whoami` for access to D1, R2 and Workflows on the intended account.
Check each command with `--dry-run` first. D1 commands target a remote database by ID unless given `--local`.

```sh
mkdir -p -m 700 ~/offroast-exports
export X=~/offroast-exports
export CLOUDFLARE_ACCOUNT_ID=...   # from .github/workflows/deploy.yml
LIVE_ID=...                       # D1_DATABASE_ID from the same file
```

For SQL export and import, `scripts/restore/d1.mjs` calls the D1 API directly. Give it a short-lived token with D1 Edit on
that account. Read the token without echoing it or putting it in shell history, then pass it only to the script so other
commands keep using your signed-in account. The script has no dry run. Verify the ID before every import.

```sh
read -rs D1_TOKEN
d1_file() { CLOUDFLARE_API_TOKEN="$D1_TOKEN" node scripts/restore/d1.mjs "$@"; }
```

Revoke the token, run `unset D1_TOKEN` and empty `$X` before ending the session.

### 1. Turn on maintenance

Set `MAINTENANCE` to `"1"` in `cloudflare.config.ts` and `workers/backup/cloudflare.config.ts`, then merge and deploy. Everyone sees a
maintenance page, and the scheduled jobs in both Workers stop. That includes the nightly dump, so a half-finished restore is never saved.

**If the database can't be read, or you're in a hurry,** change the variable on both Workers in the Cloudflare dashboard first. A deploy reads the
database before it updates the Workers, so with the database down it fails and the site stays up. Merge the change to both files anyway:
the next deploy that works goes back to what the files say. After a dashboard change, that deploy probably needs `-f force=true`.

Before going on, check that the site shows the maintenance page and that no backup is still running. One that started
earlier may not see the change, and a dump can't be replaced once it's saved:

```sh
cf workflows instances list --workflow-name offroast-backup --status running
cf workflows instances list --workflow-name offroast-backup --status queued
```

Wait for any to finish, or stop them with `cf workflows instances terminate ID --workflow-name offroast-backup --status terminate`.

### 2. Save the current database and the purge list

The export has email changes, removed passkeys and account deletions from after the backup:

```sh
d1_file export "$LIVE_ID" $X/before.sql
```

Leave it out if it can't be read, or if the failure changed accounts, emails or passkeys, such as a bad migration or someone getting in.
The cleanup would copy that damage onto the good backup.

The purge list has every account deleted in the last 100 days:

```sh
cf r2 objects list --bucket-name offroast-backups --prefix ledger/purged/ --per-page 1000 > $X/purged.json 2>&1
```

It has to be a complete list. The script stops if it's cut off, or if it's an error message.

### 3. Restore

**Before any deploy in this step,** check that `main` says `MAINTENANCE: text("1")` in both files. Otherwise the deploy reopens the site
on a database that hasn't been cleaned up:

```sh
git fetch origin && git grep -F 'MAINTENANCE: text("1")' origin/main -- cloudflare.config.ts workers/backup/cloudflare.config.ts
```

**With Time Travel**, which replaces the live database in place. Write down the bookmark it prints, since it undoes the restore:

```sh
RESTORED_ID=$LIVE_ID
cf d1 time-travel restore "$LIVE_ID" --timestamp 2027-01-15T06:00:00Z
```

Then start a new deploy, in case the database is now older than the code. It runs any missing migrations. Don't re-run an old one, since that
uses the old commit:

```sh
gh workflow run Deploy --ref main
```

**From a dump**, into a new database:

1. Download and unpack it. Then reorder it, because D1 can't import its own export as it is: some rows load before the
   tables they reference exist.

   ```sh
   cf r2 objects get daily/2027-01-15.sql.gz --bucket-name offroast-dumps > $X/dump.sql.gz
   gunzip $X/dump.sql.gz
   node scripts/restore/reorder-dump.mjs $X/dump.sql > $X/restore.sql
   ```

2. Make a new, empty database and load the dump. Don't run migrations first, since the dump includes the tables:

   ```sh
   cf d1 create --name offroast-restored
   RESTORED_ID=...  # uuid from the response
   d1_file import "$RESTORED_ID" $X/restore.sql
   ```

3. In `cloudflare.config.ts`, set `DATABASE_ID` to the new UUID and update the name in `DB: bindings.d1({ name: "offroast-restored", id: DATABASE_ID })`.
   In `workers/backup/cloudflare.config.ts`, update both `DB` fields (`name` and `id`) and the `DATABASE_ID` text binding.
   Update `D1_DATABASE_ID` in `.github/workflows/deploy.yml` and the local `predev` ID in `package.json` to match.
   Keep `--local` in `predev`. Leave both Workers in maintenance. Merge and deploy to apply any missing migrations.
   In a new account, deploy with `gh workflow run deploy.yml --ref main -f force=true`, since there are no Workers to compare with yet.

### 4. Work out the cleanup

Export the restored database, now that its migrations have run. Check that `RESTORED_ID` matches the deployed database.

```sh
d1_file export "$RESTORED_ID" $X/restored.sql
node scripts/restore/scrub.mjs $X/restored.sql --before $X/before.sql --purged $X/purged.json > $X/scrub.sql
```

Without `before.sql`, use `--no-before`. The script tries the cleanup on a local copy and changes nothing in Cloudflare. The SQL:

- signs everyone out, and clears unused sign-in links and codes
- deletes accounts on the purge list, with their data
- carries over current email addresses, removed passkeys, and account deletions asked for or canceled since the backup.
  With `--no-before` it can't, so accounts waiting to be deleted get up to 7 more days, in case one was canceled

Read what it prints. Sort out every `CHECK` line, and keep the `TELL` lines for the email to members. It names accounts by
id, never by address.

One `CHECK` needs a decision: a restored account that's missing from `before.sql` and isn't on the purge list. Either it was
deleted before the list existed (December 2026), or the failure you're recovering from lost it. To delete it, run the script again with
`--delete` and its id. Then add it to the purge list, using the name the script prints, so a later restore deletes it too:

```sh
date -u +%F > $X/today.txt
cf r2 objects put ledger/purged/NAME --bucket-name offroast-backups --content-type text/plain --file $X/today.txt
```

### 5. Clean up and check

Read `scrub.sql`, then run it. Check the target again before importing.

```sh
d1_file import "$RESTORED_ID" $X/scrub.sql
```

Export the database again and run step 4 on the new file, without `--delete`. Every count of things to clear, delete or carry over should be 0.
`CHECK` and `TELL` lines you've already dealt with can still show.

Next, delete the photos under `DELETE THESE PHOTOS` from the run that made the `scrub.sql` you ran. The cleanup removed the rows the app would have found them by, so
nothing else will. List each folder, with the slash at the end so `users/12/` doesn't match `users/120/`, and delete what it shows:

```sh
cf r2 objects list --bucket-name offroast-backups --prefix users/12/ --per-page 1000
cf r2 objects delete KEY --bucket-name offroast-backups
```

If the script says someone new had the same id, delete only the photos it names, never the whole folder. Without `before.sql` it can't tell, so
check the upload dates in the listing first: photos added after the account was deleted belong to someone else. The account's file in
`ledger/purged/` has its deletion date.

Do this before reopening, because a new account can get the same number. Then check the counts:

```sh
cf d1 query "$RESTORED_ID" --sql "SELECT (SELECT count(*) FROM users) AS users, (SELECT count(*) FROM bags) AS bags, (SELECT count(*) FROM sessions) AS sessions"
```

### 6. Reopen

Set `MAINTENANCE` back to `"0"` in both files, then merge and deploy. Sign in, open a bag with a photo, and check that the next
nightly dump is saved.

Email members about anything on the `TELL` lines. Delete everything in `~/offroast-exports`, since it holds sign-in data. After restoring a dump,
delete the old database within 90 days, since it holds members' data too.

### Open a copy from Backblaze

1. In Backblaze's **Browse Files**, download every file in the newest dated folder into a new folder under `$X`. If it has no `manifest.json.age`, that copy
   wasn't finished, so use the one before. Then download the newest file in the `removals` folder into the same new folder. It lists
   accounts removed since the copy was made.
2. With `age` installed, check and unpack it. It asks for the private key and never saves it. Pasting the whole key file works too:

   ```sh
   scripts/restore/offsite.sh open $X/2027-01-01 $X
   ```

   That leaves `$X/dump.sql`, `$X/photos` and `$X/removals.json`. It stops if a file is missing or damaged, or the removal
   list is older than the copy, and warns if there's no list. If it's interrupted while unpacking, it deletes all three, so run it again. Go on from the reorder command in "From a dump".
3. After step 4 has cleaned up the photos, upload them to the new account's bucket:

   ```sh
   scripts/restore/upload-photos.sh $X/photos offroast-backups
   ```

To only test a copy, run `scripts/restore/offsite.sh test FOLDER`. It deletes everything it opened.

### From the off-site copy

If the Cloudflare account is gone, there's no `before.sql`, and the purge list is the one saved with the photos. The nightly removal list adds accounts removed since. Unpack the photos into `$X/photos`,
and in step 4 run this before uploading them:

```sh
node scripts/restore/scrub.mjs $X/restored.sql --no-before --purged $X/photos/ledger/purged --removals $X/removals.json --photos $X/photos > $X/scrub.sql
```

If there's no `ledger` folder, no account had been purged when the copy was made, so use `--purged none`. Without a removal list, leave out `--removals`.

With the list, accounts that were removed, or already due to be, are deleted. Accounts still in their 7 days when it was made get 7 more, because
they may have canceled later. The script names those whose date has passed. To delete them now, run it again with `--delete` and their ids.

The script stops if the list can't be right: it's older than the copy, accounts from the copy were gone when it was made, or it lacks accounts from the copy's
purge list. A list made after the live database was damaged looks like that. Use the list from an earlier night, or leave out `--removals`.

Before uploading the photos, add the accounts under `ADD TO THE PURGE LIST` to the unpacked list, so a later restore deletes them too:

```sh
mkdir -p $X/photos/ledger/purged
date -u +%F > $X/photos/ledger/purged/NAME
```

`NAME` is the part after `ledger/purged/`. `upload-photos.sh` uploads these with the photos.

`--photos` lists the unpacked photos that no bag uses, such as a deleted account's. Read the list, then run the command again with
`--delete-photos` added, so they aren't uploaded. This takes the place of deleting photos in step 5. Without a removal
list, nothing records accounts deleted after the copy was made.

## From a JSON backup

Every night at 3 AM Eastern (08:00 UTC) the Worker writes the whole collection to R2 as
`nightly/offroast-YYYY-MM-DD.json` in the `offroast-backups` bucket. Export JSON in Settings
gives the same file on demand.

A backup holds bags, roasters, origins, tags, freezes, notes, orders, subscriptions and settings. It does not hold
passkeys or sessions, so after a restore you sign in with the email link and add your passkey again.

Restore into a new database and switch the Worker to it. The old database stays untouched until
you delete it.

1. Set up `$X`, the account and `d1_file` as above. Download the backup you want.

   ```sh
   cf r2 objects get nightly/offroast-2026-12-11.json --bucket-name offroast-backups > $X/backup.json
   ```

2. Turn it into SQL:

   ```sh
   node scripts/restore/backup-to-sql.mjs $X/backup.json > $X/restore.sql
   ```

3. Make a new database and note the `uuid` it prints:

   ```sh
   cf d1 create --name offroast-restored
   RESTORED_ID=...  # uuid from the response
   ```

4. Prepare the database name and ID changes from "From a dump", step 3, in both Worker configs, the deploy workflow and `predev`. Wait until the counts match before deploying.

5. Create the tables, then load the backup:

   ```sh
   cf d1 migrations apply "$RESTORED_ID" --dir migrations
   d1_file import "$RESTORED_ID" $X/restore.sql
   ```

   The migrations give your account a placeholder address. Set the one you sign in with, or no email will arrive:

   ```sh
   cf d1 query "$RESTORED_ID" --sql "UPDATE users SET email = 'you@example.com' WHERE id = 1"
   ```

6. Check the counts against the backup (`jq '.bags | length' $X/backup.json`):

   ```sh
   cf d1 query "$RESTORED_ID" --sql "SELECT state, count(*) FROM bags GROUP BY state"
   ```

7. Once the counts match, set `MAINTENANCE` to `"0"` in both Worker configs as in [Reopen](#6-reopen). Merge and deploy the changes from step 4, with `-f force=true` in a new account. Verify that the deploy summary shows the restored database ID and the sign-in page loads.

8. Sign in with the email link and add your passkey again in Settings.

Once everything looks right, delete the old database in the Cloudflare dashboard. Revoke the token, unset it and empty `$X`.

## Practice run

On Dec 10, 2026 the live data went through this path into a scratch database: 76 bags, 410 tag
links, 25 freezes and every other table came back identical, and the scratch database was deleted.

On December 23, 2026 the cleanup in step 4 was tried on local databases with made-up accounts: one purged, one with a changed
email and a removed passkey, and one waiting to be deleted. It hasn't been run on a real restore yet.
