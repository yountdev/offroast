# Incident response

Steps for containing a security incident or data exposure on Off Roast. Keep account-specific IDs, recovery codes and personal contact details in a private copy outside this public repository.

## 1. Put the site in maintenance mode

Maintenance mode shows a plain maintenance page and stops scheduled jobs (including backups, purges and reminders) so a bad state is never dumped over good backups.

- **Fastest (works even if deploys or D1 are broken):** in the Cloudflare dashboard, open both **Workers & Pages > offroast** and **offroast-backup > Settings > Variables and Secrets**, set `MAINTENANCE` to `1`, and deploy. Then merge the same change in git. The next Deploy run probably needs `-f force=true`, because the dashboard was used.
- **Via git:** set `MAINTENANCE: text("1")` in `cloudflare.config.ts` and `workers/backup/cloudflare.config.ts`, merge, then run `gh workflow run deploy.yml --ref main` and approve the deploy.

## 2. Sign everyone out

If session tokens, cookies, or a Worker secret may have been exposed, clear all active sessions, push devices, pending sign-in links/codes, and passkey challenges in D1:

```sh
cf d1 query <DATABASE_ID> --sql "DELETE FROM devices; DELETE FROM sessions; DELETE FROM login_tokens; DELETE FROM auth_challenges;"
```

Passkeys remain intact unless a passkey table row was tampered with.

## 3. Rotate secrets

Replace every secret that could have been exposed. Rotate in the provider first, update the Worker or GitHub secret, and then revoke the old value.

| Secret | Where it lives | How to replace |
| --- | --- | --- |
| `OFFROAST_CLOUDFLARE_API_TOKEN` | GitHub `production` environment | Create a new Account API token in Cloudflare with the same permissions, update the GitHub secret, then revoke the old token |
| `CLOUDFLARE_API_TOKEN` | GitHub `preview` environment | Create a new Workers Scripts Edit token, update the GitHub secret, then revoke the old token |
| `D1_EXPORT_TOKEN` | `offroast-backup` Worker secret | Create a new Account API token (D1 Edit + Account Analytics Read), update the Worker secret, then revoke the old token |
| `EMAIL_LIMITS_TOKEN` | `offroast-backup` Worker secret | Create a new Account API token (Email Sending Read), update the Worker secret, then revoke the old token |
| `TURNSTILE_SECRET_KEY` | `offroast` Worker secret | Rotate the Turnstile widget secret in Cloudflare and update the Worker secret |
| `B2_UPLOAD_KEY` | `offroast-backup` Worker secret | Create a new `writeFiles`-only Backblaze key for the backup bucket, update `B2_UPLOAD_KEY` and `B2_UPLOAD_KEY_ID` (`workers/backup/cloudflare.config.ts`), then delete the old key |
| `B2_CHECK_KEY` | `offroast` Worker secret | Create a new read/list-only Backblaze key for the backup bucket, update `B2_CHECK_KEY` and `B2_CHECK_KEY_ID` (`cloudflare.config.ts`), then delete the old key |
| `APNS_KEY` | `offroast` Worker secret | Create a new APNs `.p8` key in Apple Developer, update `APNS_KEY` and `APNS_KEY_ID` on the Worker, then revoke the old key |
| `ACTIVITYSMITH_API_KEY` | `offroast` and `offroast-backup` Worker secrets | Rotate in ActivitySmith and update both Workers |
| Backup encryption key (`age`) | Private password manager and offline copy | Generate a new `age-keygen -pq` key pair, update the public key in `workers/backup/`, keep the old private key only until older locked backups expire (up to 90 days) |
| GitHub PAT / SSH keys | Developer machines and GitHub Settings | Revoke compromised tokens or authentication keys in GitHub Settings |

If the `offroast` domain or DNS may have been tampered with, check Cloudflare DNS records, Email Routing rules, WAF/rate-limit rules (`cloudflare/rules.json`), and Porkbun registrar settings.

## 4. Restore if data was altered or deleted

Follow [docs/restore.md](restore.md) while `MAINTENANCE=1` is still active:

1. Export the current D1 database before restoring (if readable and untampered) so `scripts/restore/scrub.mjs` can preserve recent email changes, removed passkeys, and pending deletions. If an attacker may have modified accounts, emails, or passkeys in D1, skip `before.sql` and run `scrub.mjs --no-before` so attacker changes are not copied onto the clean backup.
2. Restore from D1 Time Travel, a Cloudflare `offroast-dumps` copy, or the encrypted Backblaze off-site backup.
3. Run `scripts/restore/scrub.mjs` and review its output before applying.
4. Verify row counts and app behavior, then set `MAINTENANCE=0` in both Workers.

## 5. Assess what was accessed

Check these read-only logs before they roll off:

- **Cloudflare Workers Logs & Analytics:** requests, status codes, paths, and Worker errors (7 to 31 days).
- **Cloudflare Email Sending Logs:** recent sign-in links, codes, and security notices (30 days).
- **Cloudflare Audit Log:** token use, secret changes, DNS changes, and dashboard logins.
- **D1 `security_events`:** sign-ins, email changes, passkey additions/removals, and deletion requests/cancellations (90 days).
- **Backblaze B2:** bucket file list, lock dates, and application keys.
- **GitHub Audit / Actions:** recent workflow runs, deploys, and ruleset changes.

## 6. Notify affected members and regulators

- **Timing:** Under GDPR / UK GDPR, a personal data breach that risks people's rights generally requires notifying the relevant supervisory authority within **72 hours** of becoming aware of it. US state laws have their own timelines and thresholds. Seek legal advice if personal data (emails, sign-in history, or private collections) was exposed.
- **Members:** Email affected members individually (never expose other addresses in To/Cc) with:
  1. What happened and when.
  2. What data was involved (and what was not, e.g., passwords do not exist, tokens are hashed).
  3. What you have already done (signed everyone out, rotated keys, patched the cause).
  4. What they should do (review passkeys and recent sign-in activity in Settings > Account, watch for phishing).
  5. How to reach you (`privacy@offroast.app`).

## Roll back a bad deploy

Use this when a deploy breaks the site but no data was exposed. It brings back that version's code, variables and secrets. Migrations stay applied, so first check that the old code works with any the bad deploy ran (its summary has the D1 bookmark from before them).

1. Find the version that was live before. The newest deployment is first:

   ```sh
   cf workers deployments list --worker offroast
   ```

2. Send all traffic to it. Try it with `--dry-run` first:

   ```sh
   cf workers deployments create --worker offroast --strategy percentage --versions '[{"version_id":"<VERSION_ID>","percentage":100}]'
   ```

3. Do the same for `offroast-backup` if its code changed too.
4. Check `MAINTENANCE` and any secret rotated since that version, and set them again if they went back to old values.
5. Revert the bad pull request, merge, then run the Deploy workflow. If it stops because the Worker was changed outside CI, check that the rollback is the only difference and run it again with `-f force=true`.

If a migration damaged data, turn on maintenance mode and follow [docs/restore.md](restore.md) instead.
