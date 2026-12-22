import { describe, expect, it } from "vitest";
import { render, type Message } from "../src/lib/email/layout";
import * as messages from "../src/lib/email/messages";

const TO = "person@example.com";
const ORIGIN = "https://coffee.example.com";
const LINK = `${ORIGIN}/login/email?t=abc&x=1`;
const CODE = "ABCD2345";

const ALL: Record<string, Message> = {
  signInLink: messages.linkEmail(TO, "signin", LINK),
  signUpLink: messages.linkEmail(TO, "signup", LINK),
  signInCode: messages.signInCodeEmail(TO, "signin", CODE),
  signUpCode: messages.signInCodeEmail(TO, "signup", CODE),
  confirmCode: messages.confirmCodeEmail(TO, CODE),
  newAddressCode: messages.newAddressCodeEmail(TO, CODE),
  passkeyAdded: messages.passkeyAddedEmail(ORIGIN),
  passkeyRemoved: messages.passkeyRemovedEmail(ORIGIN),
  emailChanged: messages.emailChangedEmail(ORIGIN),
  oldAddress: messages.oldAddressEmail(ORIGIN),
  deletion: messages.deletionEmail(ORIGIN, 7),
  operator: messages.operatorEmail("Off Roast backup failed", "It failed.\n\nCheck the logs."),
};

describe.each(Object.entries(ALL))("%s email", (_, message) => {
  const { html, text } = render(message);

  it("says why it was sent in both versions", () => {
    expect(text).toContain(message.reason);
    expect(html).toContain(message.heading.replaceAll("'", "’"));
    expect(text).toContain(message.heading);
  });

  it("has at most one button and loads nothing", () => {
    expect(html.match(/class="button-text"/g)?.length ?? 0).toBe(message.action ? 1 : 0);
    expect(html).not.toMatch(/<img|<script|<link|url\(|@import|src=/i);
    expect(html).not.toMatch(/display:\s*none|visibility:\s*hidden|font-size:0[^<]*>[^<&]/i);
    expect(text).not.toMatch(/<\/?[a-z]/i);
  });
});

it("carries the link and the code in both versions", () => {
  const link = render(ALL.signInLink!);
  expect(link.text).toContain(LINK);
  expect(link.html).toContain(`href="${LINK.replace("&", "&#38;")}"`);
  expect(link.html.split(LINK.replace("&", "&#38;"))).toHaveLength(2);
  const code = render(ALL.signInCode!);
  expect(code.text).toContain(CODE);
  expect(code.html).toContain("ABCD 2345");
});

it("escapes text typed by people", () => {
  const { html } = render(messages.linkEmail(`"<img src=x>"@example.com`, "signin", LINK));
  expect(html).not.toContain("<img");
  expect(html).toContain("&#60;img");
});
