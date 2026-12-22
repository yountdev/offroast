/** What an email says. The HTML and plain-text versions are both built from this. */
export interface Message {
  subject: string;
  heading: string;
  body: string[];
  action?: { label: string; url: string };
  code?: string;
  /** Shown below the button or code. */
  note?: string;
  /** What to do if it wasn't them. */
  notYou?: string;
  /** Why they got it. */
  reason: string;
  /** For sign-in and sign-up. Account and security notices leave it out. */
  sunset?: boolean;
}

// Brand direction F. The colors match DESIGN.md, since emails can't use the app's CSS.
const LIGHT = { page: "#f2f1ee", card: "#ffffff", ink: "#14120f", muted: "#56514a", line: "#dedcd7", button: "#9a4a1f", onButton: "#ffffff", sky: "#d2482b", sun: "#f5e6c8", hill: "#8a2338", ground: "#5a1324" };
const DARK: typeof LIGHT = { page: "#23211e", card: "#121110", ink: "#f1eee9", muted: "#b6b0a6", line: "#34312c", button: "#e08a55", onButton: "#181715", sky: "#7d2f1f", sun: "#d8c49c", hill: "#541726", ground: "#320b16" };
const FONT = "font-family:system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

const escape = (text: string) => text.replace(/'/g, "’").replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const spaced = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

export function renderText({ heading, body, action, code, note, notYou, reason }: Message): string {
  const main = [heading, ...body, action && `${action.label}:\n${action.url}`, code, note, notYou];
  return `${main.filter(Boolean).join("\n\n")}\n\n--\n${reason}\nOff Roast\n`;
}

const paragraph = (text: string, style = `font-size:16px;color:${LIGHT.ink}`, className = "ink") =>
  `<p class="${className}" style="margin:0 0 16px;${FONT};line-height:1.5;${style}">${escape(text).replace(/\n/g, "<br>")}</p>`;
const small = (text: string) => paragraph(text, `font-size:14px;color:${LIGHT.muted}`, "muted");

// The padding sits on the cell because Outlook ignores it on links.
const button = ({ label, url }: NonNullable<Message["action"]>) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr>
<td class="button" bgcolor="${LIGHT.button}" style="border-radius:6px;padding:13px 22px;background:${LIGHT.button}"><a class="button-text" href="${escape(url)}" style="${FONT};font-size:16px;font-weight:600;line-height:1.25;color:${LIGHT.onButton};text-decoration:none">${escape(label)}</a></td>
</tr></table>`;

const codeBox = (code: string) =>
  `<p class="page ink" style="margin:8px 0 24px;padding:16px 8px;border-radius:6px;background:${LIGHT.page};${FONT};font-size:28px;font-weight:700;line-height:1.25;letter-spacing:3px;text-align:center;color:${LIGHT.ink}">${escape(spaced(code))}</p>`;

const band = (color: "sky" | "hill" | "ground", height: number, inner = "&nbsp;") =>
  `<td class="${color}" bgcolor="${LIGHT[color]}" height="${height}" valign="bottom" style="height:${height}px;padding:0;background:${LIGHT[color]};font-size:0;line-height:0">${inner}</td>`;
const slope = (color: "hill" | "ground", height: number, radius: string) =>
  `<div class="${color}" style="height:${height}px;background:${LIGHT[color]};border-radius:${radius};font-size:0;line-height:0">&nbsp;</div>`;

// Drawn without an image, so it can't be blocked. Outlook ignores the curves and shows flat stripes.
const SUNSET = `<tr><td style="padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr>${band("sky", 44, `<!--[if !mso]><!--><div class="sun" style="width:56px;height:28px;margin:0 0 0 76%;background:${LIGHT.sun};border-radius:28px 28px 0 0"></div><!--<![endif]-->`)}</tr>
<tr>${band("sky", 24, slope("hill", 24, "100% 0 0 0"))}</tr>
<tr>${band("hill", 20, slope("ground", 20, "0 100% 0 0"))}</tr>
</table></td></tr>`;

// Gmail ignores the dark version, so the light one sits on a white plate that shows only on dark backgrounds. The plate reaches 8px past the text edge.
const logo = (origin: string) =>
  `<picture><source srcset="${origin}/brand/logo/wordmark-email-dark.png" media="(prefers-color-scheme:dark)"><img class="ink" src="${origin}/brand/logo/wordmark-email.png" width="136" height="40" alt="Off Roast" style="display:block;border:0;${FONT};font-size:20px;font-weight:800;letter-spacing:-0.5px;line-height:40px;text-indent:8px;color:${LIGHT.ink}"></picture>`;

const darkRules = `
.page{background:${DARK.page}!important}
.card{background:${DARK.card}!important;border-color:${DARK.line}!important}
.rule{border-color:${DARK.line}!important}
.ink{color:${DARK.ink}!important}
.muted{color:${DARK.muted}!important}
.button{background:${DARK.button}!important}
.button-text{color:${DARK.onButton}!important}
${(["sky", "sun", "hill", "ground"] as const).map((name) => `.${name}{background:${DARK[name]}!important}`).join("\n")}`;

export function renderHtml({ subject, heading, body, action, code, note, notYou, reason, sunset }: Message, origin: string): string {
  const content = [
    `<h1 class="ink" style="margin:0 0 14px;${FONT};font-size:28px;font-weight:700;letter-spacing:-0.5px;line-height:1.15;color:${LIGHT.ink}">${escape(heading)}</h1>`,
    ...body.map((line) => paragraph(line)),
    action && button(action),
    code && codeBox(code),
    note && small(note),
  ];
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escape(subject)}</title>
<style>:root{color-scheme:light dark}
@media (max-width:480px){.gutter{padding:16px 12px!important}.pad{padding-left:20px!important;padding-right:20px!important}.logo{padding-left:12px!important}}
@media (prefers-color-scheme:dark){${darkRules}
}</style>
</head>
<body class="page" style="margin:0;padding:0;background:${LIGHT.page}">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.page}" style="background:${LIGHT.page}"><tr><td class="gutter" align="center" style="padding:36px 20px">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.card}" style="max-width:560px;text-align:left;background:${LIGHT.card};border:1px solid ${LIGHT.line};border-radius:6px;border-collapse:separate;overflow:hidden">
<tr><td class="logo${sunset ? "" : " rule"}" style="padding:13px 24px${sunset ? "" : `;border-bottom:1px solid ${LIGHT.line}`}">${logo(origin)}</td></tr>
${sunset ? SUNSET : ""}
<tr><td class="pad" style="padding:32px 32px 8px">
${content.filter(Boolean).join("\n")}
</td></tr>
<tr><td class="pad" style="padding:0 32px 16px"><div class="rule" style="border-top:1px solid ${LIGHT.line};padding-top:18px">
${[notYou, reason].filter((line) => line !== undefined).map(small).join("\n")}
</div></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;
}

/** `origin` is where the logo loads from. */
export const render = (message: Message, origin: string) => ({ subject: message.subject, text: renderText(message), html: renderHtml(message, origin) });
