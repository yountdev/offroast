import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { render, type Message } from "../src/lib/email/layout";
import * as messages from "../src/lib/email/messages";

const TO = "person@example.com";
const ORIGIN = "https://coffee.example.com";
const LINK = `${ORIGIN}/login/email#t=abc&x=1`;
const CODE = "ABCD2345";

const ALL: Record<string, Message> = {
  signInLink: messages.linkEmail(TO, "signin", LINK, CODE),
  signUpLink: messages.linkEmail(TO, "signup", LINK, CODE),
  signInCode: messages.signInCodeEmail(TO, "signin", CODE),
  signUpCode: messages.signInCodeEmail(TO, "signup", CODE),
  confirmCode: messages.confirmCodeEmail(TO, CODE),
  newAddressCode: messages.newAddressCodeEmail(TO, CODE),
  passkeyAdded: messages.passkeyAddedEmail(ORIGIN),
  passkeyRemoved: messages.passkeyRemovedEmail(ORIGIN),
  emailChanged: messages.emailChangedEmail(ORIGIN),
  oldAddress: messages.oldAddressEmail(ORIGIN),
  deletion: messages.deletionEmail(ORIGIN, "January 4, 2027"),
  operator: messages.operatorEmail("Off Roast backup failed", "It failed.\n\nCheck the logs."),
};

describe.each(Object.entries(ALL))("%s email", (_, message) => {
  const { html, text } = render(message, ORIGIN);

  it("has its heading and footer in both versions", () => {
    expect(text).toContain(message.footer);
    expect(html.replace(/<\/?a\b[^>]*>/g, "")).toContain(message.footer);
    expect(html).toContain(message.heading.replaceAll("'", "’"));
    expect(text).toContain(message.heading);
  });

  it("has at most one button and loads only our own pictures", () => {
    expect(html.match(/class="button-text"/g)?.length ?? 0).toBe(message.action ? 1 : 0);
    expect([...html.matchAll(/(?:src|srcset)="([^"]*)"/g)].map((m) => m[1])).toEqual(
      [
        "logo/wordmark-email-dark",
        "logo/wordmark-email",
        ...(message.sunset ? ["sunset-email-dark", "sunset-email"] : []),
      ].map((name) => `${ORIGIN}/brand/${name}.svg`),
    );
    expect(html).not.toMatch(/<script|<link|url\(|@import/i);
    expect(html).not.toMatch(/display:\s*none|visibility:\s*hidden|font-size:0[^<]*>[^<&]/i);
    expect(text).not.toMatch(/<\/?[a-z]/i);
  });
});

it("carries the link and the code in both versions, and keeps codes out of subjects and inbox previews", () => {
  const link = render(ALL.signInLink!, ORIGIN);
  expect(link.text).toContain(LINK);
  expect(link.text).toContain(CODE);
  expect(link.html).toContain(`href="${LINK.replace("&", "&#38;")}"`);
  expect(link.html).toContain("ABCD 2345");
  expect(link.html.split(LINK.replace("&", "&#38;"))).toHaveLength(2);
  const code = render(ALL.signInCode!, ORIGIN);
  expect(code.text).toContain(CODE);
  expect(code.html).toContain("ABCD 2345");
  for (const [name, message] of Object.entries(ALL)) {
    expect(message.subject, name).not.toContain(CODE);
    const rendered = render(message, ORIGIN);
    const preview = rendered.html
      .replace(/<head>[\s\S]*?<\/head>/, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    expect(preview, name).not.toContain(CODE);
    expect(preview, name).not.toContain("ABCD 2345");
  }
});

it("gives addresses the color of the text around them", () => {
  for (const message of Object.values(ALL)) {
    const { html, text } = render(message, ORIGIN);
    const plain = html.replace(/<head>[\s\S]*<\/head>/, "").replace(/<a\b[\s\S]*?<\/a>/g, "");
    expect(plain).not.toMatch(/\S@\S/);
    expect(text).not.toContain("mailto:");
    for (const [, color, link] of html.matchAll(/<p class="muted"[^>]*;color:(#\w+)">[^<]*(<a [^>]*>)/g)) {
      expect(link).toContain('class="muted"');
      expect(link).toContain(`color:${color};`);
    }
  }
  expect(render(ALL.signInLink!, ORIGIN).html).toMatch(
    /Sent to <a class="muted" href="mailto:person@example\.com" style="color:#\w+;text-decoration:none">person@example\.com<\/a>\.<\/p>/,
  );
  expect(render(ALL.oldAddress!, ORIGIN).html).toMatch(
    /email <a class="muted" href="mailto:[^"]+" style="color:#\w+;text-decoration:underline">/,
  );
});

it("keeps unusual addresses intact", () => {
  const { html } = render(messages.linkEmail("o'brien+a&b@example.co.uk", "signin", LINK, CODE), ORIGIN);
  expect(html).toContain('href="mailto:o&#39;brien%2Ba%26b@example.co.uk"');
  expect(html).toContain(">o&#39;brien+a&#38;b@example.co.uk</a>.");
});

it("escapes text typed by people", () => {
  const { html } = render(messages.linkEmail(`"<img src=x>"@example.com`, "signin", LINK, CODE), ORIGIN);
  expect(html).not.toContain("<img src=x");
  expect(html).toContain("&#60;img");
});

it("keeps the sunset to sign-in and sign-up", () => {
  expect(Object.keys(ALL).filter((name) => ALL[name]!.sunset)).toEqual([
    "signInLink",
    "signUpLink",
    "signInCode",
    "signUpCode",
  ]);
});

it("includes the formatted removal date and sign-in link in the deletion email", () => {
  const { html, text } = render(ALL.deletion!, ORIGIN);
  expect(text).toContain("deleted on January 4, 2027.");
  expect(text).toContain(`${ORIGIN}/login`);
  expect(html).toContain("deleted on January 4, 2027.");
  expect(html).toContain(`href="${ORIGIN}/login"`);
});

it("links to pictures that stand on their own", () => {
  for (const name of ["logo/wordmark-email", "logo/wordmark-email-dark", "sunset-email", "sunset-email-dark"]) {
    const svg = readFileSync(`public/brand/${name}.svg`, "utf8");
    expect(svg).toMatch(/^<svg xmlns="[^"]+" width="\d+" height="\d+" viewBox=/);
    if (name.startsWith("sunset")) expect(svg).toContain('preserveAspectRatio="none"');
    expect(svg).not.toMatch(/<script|<text|<style|href|url\(/i);
  }
});
