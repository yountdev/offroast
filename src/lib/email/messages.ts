import type { LoginPurpose } from "../auth/users";
import { CONTACT } from "../feedback";
import type { Message } from "./layout";

const REQUESTED = (to: string) => `Sent to ${to} because someone entered it on Off Roast.`;
const ACCOUNT = "You got this because it's about the security of your Off Roast account.";
const OPERATOR = "You got this because you run Off Roast.";
const NOT_YOU = "If this wasn't you, sign in, remove any passkeys you don't recognize and sign out your other devices.";
const IGNORE_LINK = "If you didn't ask for this, you can ignore it. Don't forward this email or share the link.";
const IGNORE_CODE = "If you didn't ask for this, you can ignore it. Never give the code to anyone else.";
const CODE_NOTE = "It works once and expires in 10 minutes.";

export const linkEmail = (to: string, purpose: LoginPurpose, url: string): Message => ({
  ...(purpose === "signup"
    ? { subject: "Finish creating your Off Roast account", heading: "Finish creating your account", body: ["Confirm your email to create your account."], action: { label: "Create account", url } }
    : { subject: "Sign in to Off Roast", heading: "Sign in to Off Roast", body: ["Here's the link you asked for."], action: { label: "Sign in", url } }),
  preview: "This link works once and expires in 15 minutes.",
  note: "It works once and expires in 15 minutes. Open it in the same browser where you asked for it. Anywhere else, you'll get a code to type there.",
  notYou: IGNORE_LINK,
  reason: REQUESTED(to),
});

const codeEmail = (to: string, code: string, words: Pick<Message, "subject" | "heading" | "body">): Message => ({
  ...words,
  preview: CODE_NOTE,
  code,
  note: CODE_NOTE,
  notYou: IGNORE_CODE,
  reason: REQUESTED(to),
});

export const signInCodeEmail = (to: string, purpose: LoginPurpose, code: string) =>
  codeEmail(
    to,
    code,
    purpose === "signup"
      ? { subject: `Off Roast sign-up code: ${code}`, heading: "Your sign-up code", body: ["Type this code in the Off Roast app to finish creating your account."] }
      : { subject: `Off Roast sign-in code: ${code}`, heading: "Your sign-in code", body: ["Type this code in the Off Roast app to sign in."] },
  );

export const confirmCodeEmail = (to: string, code: string): Message => ({
  ...codeEmail(to, code, { subject: `Off Roast code: ${code}`, heading: "Confirm it's you", body: ["Type this code in Off Roast to continue with a change to your account."] }),
  notYou: `Never give the code to anyone else. ${NOT_YOU}`,
  reason: ACCOUNT,
});

export const newAddressCodeEmail = (to: string, code: string) =>
  codeEmail(to, code, { subject: `Off Roast code: ${code}`, heading: "Confirm your new email", body: ["Type this code in Off Roast to use this address for your account."] });

const notice = (origin: string, words: Pick<Message, "subject" | "heading" | "body">): Message => ({
  ...words,
  preview: words.body[0]!,
  action: { label: "Review your account", url: `${origin}/settings/account` },
  notYou: NOT_YOU,
  reason: ACCOUNT,
});

export const passkeyAddedEmail = (origin: string) =>
  notice(origin, { subject: "A passkey was added to your Off Roast account", heading: "A passkey was added", body: ["A new passkey can now sign in to your account."] });

export const passkeyRemovedEmail = (origin: string) =>
  notice(origin, { subject: "A passkey was removed from your Off Roast account", heading: "A passkey was removed", body: ["A passkey was removed, and your other devices were signed out."] });

const EMAIL_CHANGED = { subject: "Your Off Roast email changed", heading: "Your email changed" };

export const emailChangedEmail = (origin: string) => notice(origin, { ...EMAIL_CHANGED, body: ["Your account now uses this address."] });

/** The old address can no longer get a sign-in link. */
export const oldAddressEmail = (origin: string): Message => ({
  ...notice(origin, { ...EMAIL_CHANGED, body: ["Your account now uses a different address, and your other devices were signed out."] }),
  notYou: `If this wasn't you, sign in with a passkey and change the email back. If you don't have one, email ${CONTACT} for help.`,
});

export const deletionEmail = (origin: string, days: number): Message => ({
  subject: "Your Off Roast account will be deleted",
  preview: `Everything in it will be deleted in ${days} days.`,
  heading: "Your account will be deleted",
  body: [`Your account and everything in it will be deleted in ${days} days.`, "To keep it, sign in before then and choose Keep my account."],
  action: { label: "Sign in", url: `${origin}/login` },
  notYou: NOT_YOU,
  reason: ACCOUNT,
});

/** For whoever runs the app. Blank lines in the text start a new paragraph. */
export const operatorEmail = (subject: string, text: string): Message => {
  const body = text.split("\n\n");
  return { subject, preview: body[0]!, heading: subject, body, reason: OPERATOR };
};
