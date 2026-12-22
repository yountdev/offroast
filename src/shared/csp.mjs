/** Runs before the page draws, so styles can tell that scripts are on. */
export const JS_FLAG = 'document.documentElement.dataset.js="";';

const TURNSTILE = "https://challenges.cloudflare.com";

/** @param {string[]} scriptHashes */
export const contentSecurityPolicy = (scriptHashes) =>
  [
    "default-src 'self'",
    `script-src 'self' ${TURNSTILE} ${scriptHashes.map((h) => `'sha256-${h}'`).join(" ")}`,
    `frame-src ${TURNSTILE}`,
    // Charts set their sizes with style attributes.
    "style-src 'self' 'unsafe-inline'",
    // Photo choices load straight from the roaster's site.
    "img-src 'self' data: blob: https:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
