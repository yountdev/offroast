import { FAVICON, WORDMARK, WORDMARK_REVERSED } from "../shared/brand";

const STYLE = [
  ":root{color-scheme:light dark;--bg:#fff;--surface:#fff;--sunken:#f2f1ee;--ink:#14120f;--muted:#56514a;--line:#dedcd7;--accent:#9a4a1f;--ground:#12452f}",
  "@media(prefers-color-scheme:dark){:root{--bg:#121110;--surface:#181715;--sunken:#23211e;--ink:#f1eee9;--muted:#b6b0a6;--line:#34312c;--accent:#e08a55;--ground:#123527}}",
  "body{display:flex;flex-direction:column;min-height:100dvh;margin:0;background:var(--bg);color:var(--ink);font:1rem/1.5 system-ui,sans-serif;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}",
  "::selection{background:color-mix(in srgb,var(--accent) 22%,transparent);color:var(--ink)}",
  ":focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}",
  "header{border-bottom:1px solid var(--line);background:var(--bg);color:var(--ink)}",
  "header .bar{display:flex;align-items:center;gap:1.5rem;box-sizing:border-box;width:100%;max-width:76rem;min-height:3.5rem;margin-inline:auto;padding-inline:max(1.25rem,env(safe-area-inset-left,0px)) max(1.25rem,env(safe-area-inset-right,0px))}",
  "header .mark{display:flex;align-items:center;flex-shrink:0;width:7.5rem;min-height:2.75rem;color:inherit;text-decoration:none}",
  ".mark img{display:block;width:100%;height:auto;translate:-2.8%}",
  "main{flex:1;box-sizing:border-box;width:100%;max-width:76rem;margin-inline:auto;padding:3rem max(1.25rem,env(safe-area-inset-right,0px)) 9rem max(1.25rem,env(safe-area-inset-left,0px))}",
  "h1{margin:0 0 .75rem;font-size:clamp(1.7rem,5vw,2.3rem);line-height:1.15;font-weight:700;letter-spacing:-.015em;color:var(--ink);text-wrap:balance}",
  "main p{margin:0 0 1.25rem;max-width:65ch;color:var(--muted);text-wrap:pretty}",
  "main nav{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem 1.5rem;margin-top:1.5rem}",
  "main a{display:inline-flex;align-items:center;min-height:2.75rem;color:var(--accent);text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:.18em;transition:color 150ms}",
  ".btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-height:2.75rem;padding:0 1.1rem;border:1px solid transparent;border-radius:6px;background:var(--accent);color:var(--surface);font-weight:600;text-decoration:none;transition:background-color 150ms}",
  ".btn:hover{background:color-mix(in srgb,var(--accent) 86%,var(--ink))}",
  ".btn:active{background:color-mix(in srgb,var(--accent) 74%,var(--ink));translate:0 1px}",
  '.ref{margin:2rem 0 0;font:.82rem/1.5 ui-monospace,Menlo,Consolas,"Liberation Mono",monospace;letter-spacing:.04em;color:var(--muted)}',
  "footer{position:relative;padding-bottom:env(safe-area-inset-bottom,0px);background:var(--ground);color:#dfeadf}",
  ".edge{position:absolute;inset:auto 0 100%;pointer-events:none}",
  ".ground{display:block;width:100%;height:4.5rem;margin-bottom:-1px;pointer-events:none;fill:var(--ground)}",
  "footer .bar{display:flex;align-items:center;justify-content:space-between;gap:.5rem 1.5rem;box-sizing:border-box;width:100%;max-width:76rem;min-height:5rem;margin-inline:auto;padding-inline:max(1.25rem,env(safe-area-inset-left,0px)) max(1.25rem,env(safe-area-inset-right,0px))}",
  "footer a{display:inline-flex;align-items:center;gap:.25rem;min-height:2.75rem;color:inherit;text-decoration:none}",
  "footer .mark{flex-shrink:0;width:7rem}",
  "footer nav{display:flex;gap:0 1.5rem;font-size:.9rem}",
  "footer nav a:hover{color:#fff;text-decoration:underline;text-underline-offset:4px}",
  "footer ::selection{background:#dfeadf;color:var(--ground)}",
  "footer :focus-visible{outline:2px solid currentColor;outline-offset:2px}",
  ".ext{flex-shrink:0}",
  "@media(max-width:47.99rem){.ground{height:3rem}header .mark{width:7rem}main{padding-top:2rem;padding-bottom:6rem}footer .bar{display:block;min-height:0;padding-bottom:1rem}footer nav{justify-content:space-between;gap:0;margin-inline:-.5rem}footer nav a{padding-inline:.5rem}}",
  "@media(max-width:22rem){header .mark{width:6rem}}",
  "@media(max-width:22.4em){footer nav{flex-wrap:wrap;justify-content:flex-start}}",
  "@media(prefers-reduced-motion:reduce){main a,.btn{transition:none}.btn:active{translate:none}}",
  "@media(forced-colors:active){.btn{border-color:currentColor}footer{forced-color-adjust:none}}",
].join("");

const FOOTER_ARROW =
  '<svg class="ext" viewBox="0 0 256 256" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M204 64v104a12 12 0 0 1-24 0V93L72.49 200.49a12 12 0 0 1-17-17L163 76H88a12 12 0 0 1 0-24h104a12 12 0 0 1 12 12"/></svg>';

/**
 * A page for when the app can't or shouldn't render one. `body` is HTML that goes under the heading, and `note` goes above everything.
 * The backup worker uses this too, and it builds without the constants from astro.config.mjs, so don't read them here.
 */
export const plainPage = (heading: string, body: string, note = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#121110" media="(prefers-color-scheme: dark)"><meta name="robots" content="noindex"><title>${heading} / Off Roast</title><link rel="icon" href="${FAVICON}" type="image/svg+xml"><style>${STYLE}</style></head><body>${note}<header><div class="bar"><a href="/" aria-label="Off Roast home" class="mark"><picture><source media="(prefers-color-scheme:dark)" srcset="${WORDMARK_REVERSED}"><img src="${WORDMARK}" alt="" width="145" height="31"></picture></a></div></header><main><h1>${heading}</h1>${body}</main><footer><div class="edge"><svg viewBox="0 0 1600 90" class="ground" preserveAspectRatio="none" aria-hidden="true"><path d="M0 44C180 10 390 8 640 32S1060 66 1250 42 1490 14 1600 24V90H0Z"/></svg></div><div class="bar"><a href="/" aria-label="Off Roast home" class="mark"><img src="${WORDMARK_REVERSED}" alt="" width="145" height="31"></a><nav aria-label="Footer"><a href="/help">Help</a><a href="/changelog">Changelog</a><a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="https://github.com/yountdev/offroast" target="_blank" rel="noopener">GitHub ${FOOTER_ARROW}</a></nav></div></footer></body></html>`;
