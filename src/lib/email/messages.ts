import type { LoginPurpose } from "../auth/users";
import { CONTACT } from "../feedback";
import type { Message } from "./layout";

const SENT_TO = (to: string) => `Sent to ${to}.`;
const ACCOUNT = "This is a notice about your Off Roast account.";
const OPERATOR = "You got this because you run Off Roast.";
const NOT_YOU = "If this wasn't you, sign in, remove any passkeys you don't recognize and sign out your other devices.";
const IGNORE_LINK = "If you didn't ask for this, ignore it and don't share the link or code.";
const IGNORE_CODE = "If you didn't ask for this, you can ignore it. Never give the code to anyone else.";
const LINK_NOTE = "This link and code work once and expire in 15 minutes.";
const CODE_WARNING = "Only type this at offroast.app, in the browser where you asked. We'll never ask you for it.";
const SIGNIN_CODE_NOTE = "It works once and expires in 15 minutes.";
const CODE_NOTE = "It works once and expires in 10 minutes.";

export const linkEmail = (to: string, purpose: LoginPurpose, url: string, code: string): Message => ({
  ...(purpose === "signup"
    ? {
        subject: "Finish creating your Off Roast account",
        heading: "Finish creating your account",
        body: [
          LINK_NOTE,
          "Open the button in the browser where you asked, or type the code below on offroast.app. We'll never ask you for it.",
        ],
        action: { label: "Create account", url },
      }
    : {
        subject: "Sign in to Off Roast",
        heading: "Sign in to Off Roast",
        body: [
          LINK_NOTE,
          "Open the button in the browser where you asked, or type the code below on offroast.app. We'll never ask you for it.",
        ],
        action: { label: "Sign in", url },
      }),
  code,
  note: CODE_WARNING,
  notYou: IGNORE_LINK,
  footer: SENT_TO(to),
  sunset: true,
});

const codeEmail = (
  to: string,
  code: string,
  words: Pick<Message, "subject" | "heading" | "body">,
  note = CODE_NOTE,
): Message => ({
  ...words,
  code,
  note,
  notYou: IGNORE_CODE,
  footer: SENT_TO(to),
});

export const signInCodeEmail = (to: string, purpose: LoginPurpose, code: string): Message => ({
  ...codeEmail(
    to,
    code,
    purpose === "signup"
      ? {
          subject: "Your Off Roast sign-up code",
          heading: "Your sign-up code",
          body: [
            "Type this code in the Off Roast app to finish creating your account.",
            "Only enter it where you asked for it. We'll never ask you to share this code.",
          ],
        }
      : {
          subject: "Your Off Roast sign-in code",
          heading: "Your sign-in code",
          body: [
            "Type this code in the Off Roast app to sign in.",
            "Only enter it where you asked for it. We'll never ask you to share this code.",
          ],
        },
    SIGNIN_CODE_NOTE,
  ),
  sunset: true,
});

export const confirmCodeEmail = (to: string, code: string): Message => ({
  ...codeEmail(to, code, {
    subject: "Confirm it's you on Off Roast",
    heading: "Confirm it's you",
    body: [
      "Type this code in Off Roast to continue with a change to your account.",
      "Only enter it at offroast.app where you asked for it. We'll never ask you for it.",
    ],
  }),
  notYou: `Never give the code to anyone else. ${NOT_YOU}`,
});

export const newAddressCodeEmail = (to: string, code: string) =>
  codeEmail(to, code, {
    subject: "Confirm your new Off Roast email",
    heading: "Confirm your new email",
    body: [
      "Type this code in Off Roast to use this address for your account.",
      "Only enter it at offroast.app where you asked for it. We'll never ask you for it.",
    ],
  });

const notice = (origin: string, words: Pick<Message, "subject" | "heading" | "body">): Message => ({
  ...words,
  action: { label: "Review your account", url: `${origin}/settings/account` },
  notYou: NOT_YOU,
  footer: ACCOUNT,
});

export const passkeyAddedEmail = (origin: string) =>
  notice(origin, {
    subject: "A passkey was added to your Off Roast account",
    heading: "A passkey was added",
    body: ["A new passkey can now sign in to your account."],
  });

export const passkeyRemovedEmail = (origin: string) =>
  notice(origin, {
    subject: "A passkey was removed from your Off Roast account",
    heading: "A passkey was removed",
    body: ["It can no longer sign in to your account, and your other devices were signed out."],
  });

const EMAIL_CHANGED = { subject: "Your Off Roast email changed", heading: "Your email changed" };

export const emailChangedEmail = (origin: string) =>
  notice(origin, { ...EMAIL_CHANGED, body: ["Your account now uses this address."] });

/** The old address can no longer get a sign-in link. */
export const oldAddressEmail = (origin: string): Message => ({
  ...notice(origin, {
    ...EMAIL_CHANGED,
    body: ["Your account now uses a different address, and your other devices were signed out."],
  }),
  notYou: `If this wasn't you, sign in with a passkey and change the email back. If you don't have one, email ${CONTACT} for help.`,
});

export const deletionEmail = (origin: string, date: string): Message => ({
  subject: "Your Off Roast account will be deleted",
  heading: "Your account will be deleted",
  body: [
    `Your account and everything in it will be deleted on ${date}.`,
    "To keep it, sign in before that date and choose Keep my account.",
  ],
  action: { label: "Sign in", url: `${origin}/login` },
  notYou: NOT_YOU,
  footer: ACCOUNT,
});

/** For whoever runs the app. Blank lines in the text start a new paragraph. */
export const operatorEmail = (subject: string, text: string): Message => {
  const body = text.split("\n\n");
  return { subject, heading: subject, body, footer: OPERATOR };
};
