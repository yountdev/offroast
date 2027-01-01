## TL;DR

- Your coffee data is yours. It’s never sold, and there are no ads.
- Off Roast stores your email address, the coffee you add, and which devices you sign in on.
- Cloudflare runs the servers. Once a month, an encrypted backup is saved to Backblaze, a separate storage company, which doesn’t have the key.
- Visits to public pages are counted, but nobody follows you around the web.
- You can delete your account whenever you like. It’s gone from the app after 7 days, and from backups within 90 days after that.

The rest of this page has the details.

## Who runs it

Off Roast is a small app run by an independent developer in the United States. It has no ads, it doesn’t track you across other sites, and your data is never sold.

For privacy questions or requests, email [privacy@offroast.app](mailto:privacy@offroast.app). Messages arrive through Cloudflare in the developer’s personal inbox at another email provider. They’re kept as a record of your request, and deleted when they’re no longer needed or if you ask.

You must be at least 13 to have an account. If a child under 13 has one, email us and we’ll delete it.

## What it stores

- Your email address and time zone.
- The coffee you add: bags, dates, notes, photos, orders, prices if you track them, and settings.
- For each passkey, its name and public key. Your fingerprint, face or screen lock never leaves your device.
- For each signed-in device, a label such as “Safari on iPhone” and when it was last used.
- Sign-ins and changes to your account, for 90 days.
- A count of failed sign-ins each hour, with nothing about who tried, to spot break-in attempts.

Location and camera details are removed from JPEG, PNG and WebP photos when you add them.

If you ask for a sign-up email but don’t finish, your address is removed within two days, and from backups within 90 days after that.

## Why it’s used

Your account and coffee data are used to run the app you signed up for, as agreed in the [terms](/terms). That includes emailing you sign-in links, codes and notices about your account. You need to give an email address to have an account.

Sign-in history, spam checks, server logs, visit counts, backups and records of removed accounts are used to keep the app secure, working and recoverable, and to keep deleted accounts deleted. The law calls this a legitimate interest, and you can object to it.

## Cookies and browser storage

Off Roast sets a cookie to keep you signed in until you sign out or don’t use it for 30 days, and a short-lived one while you sign in by email. In your browser, it also keeps unsaved drafts, display choices and a record that your passkey’s name was updated. The demo keeps its data in your browser, unless you choose to copy your demo bags into a new account.

## On your iPhone

The iPhone app keeps your sign-in token in the iPhone's Keychain. It also saves a copy of your bags, their notes and photos, your totals and settings, the help pages and your display choices, so the app opens quickly and can be read offline. Signing out removes your bags, notes, photos, totals and settings from the phone. A data export you share from the app goes wherever you send it.

## Who else handles it

Cloudflare hosts the app, its database, photos and backups, and delivers its email. It also runs a spam check on the email form, which looks at details such as your IP address and browser. Cloudflare also uses those details to improve its bot detection.

- **Server logs:** Cloudflare sees your IP address when you visit. Its logs keep it, along with your browser type and the pages you open, for about a month. Off Roast doesn’t save IP addresses in its database.
- **Connection errors:** when a page fails to load, your browser may send Cloudflare a brief error report through Network Error Logging. Cloudflare says it doesn’t keep IP addresses from these reports.
- **Visit counts:** on public pages, such as the home page, help and demo, Cloudflare Web Analytics counts visits and measures how fast pages load. It doesn’t use cookies or keep your IP address. If you arrive from a link with a referral code, that visit is counted under the code.
- **Email records:** Cloudflare keeps a record of emails sent for about a month. If an address doesn’t exist or reports an email as spam, Cloudflare keeps it on a do-not-send list until it’s taken off, even if the account is deleted.

A copy of the database and photos is also saved to Backblaze once a month, in case something happens to the Cloudflare account. A short list of removed accounts, described below, is saved there every night. Both are encrypted before they leave Cloudflare, and Backblaze doesn’t have the key.

The feedback links open GitHub, where anything you post is public.

When you add a product link, Off Roast opens that page and saves a photo from it. If you pick a different photo, the choices load in your browser from the shop or its image host, which can see your IP address.

Off Roast is run from the United States. Your data is handled there and in other countries where Cloudflare and Backblaze operate. Both say they follow the [Data Privacy Framework](https://www.dataprivacyframework.gov/), a set of rules for sending data from the EU and UK to the United States.

## Your choices

In [Settings, Account](/settings/account) you can change your email, sign out devices or delete your account, and in [Settings, Data](/settings/data) you can export your data as a file. The file has your bags, orders, tags and settings. It leaves out photos, recently deleted bags and account details such as your email and devices.

You can also email to ask for a copy of all your data, including photos, or to have it corrected, deleted, limited or moved, or to object to how it’s used. You’ll get an answer within a month. If you’re in the EU or UK, you can also complain to your data protection regulator.

## Deleting bags and accounts

Bags you delete are kept with their photos for 30 days, so you can restore them.

When you delete your account, you’re signed out everywhere right away. You can change your mind for 7 days. After that, your bags, photos, settings, passkeys, sign-in history and email address are removed from the app.

Backups aren’t edited, so copies stay in them until they expire. Once something is removed from the app, such as an account after its 7 days, it’s gone from backups within another 90 days. Daily backups are kept for 35 days and monthly ones for 85. They hold everything except your photos. The encrypted copies on Backblaze, which also hold photos, are deleted on the same schedule as the monthly ones. Backups are only used to recover from a failure and to test that recovery works.

When you ask to delete your account, Off Roast saves a scrambled ID and the date, so your account can be removed again if a backup is restored. That record is kept for 100 days after your account is removed, and for up to another 90 days in backups. If you change your mind, it only stays in backups, for up to 90 days. It doesn’t include your email or any coffee data.

## Changes

If this page changes in an important way, you’ll get an email before the change takes effect.
