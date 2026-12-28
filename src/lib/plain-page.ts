import { FAVICON, WORDMARK, WORDMARK_REVERSED } from "../shared/brand";

/**
 * A page for when the app can't or shouldn't render one. `body` is HTML that goes under the heading, and `note` goes above everything.
 * The backup worker uses this too, and it builds without the constants from astro.config.mjs, so don't read them here.
 */
export const plainPage = (
  heading: string,
  body: string,
  note = "",
) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>${heading} / Off Roast</title><link rel="icon" href="${FAVICON}"><style>
:root{color-scheme:light dark}body{display:flex;flex-direction:column;min-height:100dvh;margin:0;background:light-dark(#fff,#121110);color:light-dark(#14120f,#f1eee9);font:1rem/1.5 system-ui,sans-serif}
main{flex:1;box-sizing:border-box;width:100%;max-width:76rem;margin:auto;padding:1.5rem 1.25rem 4rem}img{display:block;width:7.5rem;height:auto}h1{margin:3.5rem 0 .5rem;font-size:1.7rem;line-height:1.15}p{margin:0 0 1rem;color:light-dark(#56514a,#b6b0a6)}
nav{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem 1.5rem}a{display:inline-flex;align-items:center;min-height:2.75rem;color:light-dark(#9a4a1f,#e08a55);text-underline-offset:.18em}.btn{padding:0 1.1rem;border-radius:6px;background:light-dark(#9a4a1f,#e08a55);color:light-dark(#fff,#181715);font-weight:600;text-decoration:none}.btn:hover{background:color-mix(in srgb,light-dark(#9a4a1f,#e08a55) 86%,light-dark(#14120f,#f1eee9))}.btn:focus-visible{outline-color:light-dark(#9a4a1f,#e08a55)}.ref{margin:1.5rem 0 0;font:.82rem/1.5 ui-monospace,Menlo,Consolas,"Liberation Mono",monospace;letter-spacing:.04em}:focus-visible{outline:2px solid;outline-offset:2px}svg{display:block;width:100%;height:7rem;fill:light-dark(#12452f,#123527)}
</style></head><body>${note}<main><a href="/" aria-label="Off Roast home"><picture><source media="(prefers-color-scheme:dark)" srcset="${WORDMARK_REVERSED}"><img src="${WORDMARK}" alt="" width="120" height="25"></picture></a><h1>${heading}</h1>${body}</main><svg viewBox="0 0 1600 140" preserveAspectRatio="none" aria-hidden="true"><path d="M0 44C180 10 390 8 640 32S1060 66 1250 42 1490 14 1600 24V140H0Z"/></svg></body></html>`;
