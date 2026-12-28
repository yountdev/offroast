import { OPEN_SHARE } from "../email-quota";
import { DAY, iso } from "./time";
import { OWNER_ID } from "./users";

/** Each account's first emails a day can use the members' part of the quota. The rest can't, so one person can't use it up. */
const FIRST_EMAILS = 3;
/** Anyone can make many new accounts, so each gets less, and the last tenth is for older ones. */
const FIRST_EMAILS_NEW_ACCOUNT = 1;
const NEW_ACCOUNT_SHARE = 0.9;
const NEW_FOR = 30 * DAY;

export interface MailAccount {
  id: number;
  created_at: string;
}

export const isNewAccount = (account: MailAccount, now: number) =>
  account.id !== OWNER_ID && account.created_at > iso(now - NEW_FOR);

/** How much of the email quota can be used up before this email has to wait, or null for all of it. */
export function mailShare(account: MailAccount, emailsToday: number, now: number): number | null {
  if (account.id === OWNER_ID) return null;
  const isNew = isNewAccount(account, now);
  if (emailsToday > (isNew ? FIRST_EMAILS_NEW_ACCOUNT : FIRST_EMAILS)) return OPEN_SHARE;
  return isNew ? NEW_ACCOUNT_SHARE : null;
}
