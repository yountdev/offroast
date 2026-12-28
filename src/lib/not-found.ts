import { plainPage } from "./plain-page";
import { PREVIEW_NOTE } from "./preview";

const NOT_FOUND = plainPage(
  "Page not found",
  '<p>The link may be old or mistyped.</p><nav aria-label="Page not found"><a href="/">Go to Off Roast</a><a href="/help">Help</a><a href="/demo">Try the demo</a></nav>',
  PREVIEW_NOTE,
);

export const notFound = () =>
  new Response(NOT_FOUND, {
    status: 404,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
