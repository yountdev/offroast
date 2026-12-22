/** What an email says. The HTML and plain-text versions are both built from this. */
export interface Message {
  subject: string;
  /** The line inboxes show after the subject. */
  preview: string;
  heading: string;
  body: string[];
  action?: { label: string; url: string };
  code?: string;
  /** Shown below the button or code, such as when it expires. */
  note?: string;
  /** What to do if it wasn't them. */
  notYou?: string;
  /** Why they got it. */
  reason: string;
}

// Placeholder neutrals until the brand direction is chosen.
const LIGHT = { page: "#f2f1ee", card: "#ffffff", ink: "#14120f", muted: "#56514a", line: "#dedcd7", button: "#14120f", onButton: "#ffffff" };
const DARK = { page: "#121110", card: "#181715", ink: "#f1eee9", muted: "#b6b0a6", line: "#34312c", button: "#f1eee9", onButton: "#14120f" };
const FONT = "font-family:system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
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

const fallback = (url: string) =>
  `<p class="muted" style="margin:0 0 16px;${FONT};font-size:14px;line-height:1.5;color:${LIGHT.muted};word-break:break-all">If the button doesn't work, open this link:<br><a class="muted" href="${escape(url)}" style="color:${LIGHT.muted}">${escape(url)}</a></p>`;

const darkRules = `
.page{background:${DARK.page}!important}
.card{background:${DARK.card}!important;border-color:${DARK.line}!important}
.ink{color:${DARK.ink}!important}
.muted{color:${DARK.muted}!important}
.button{background:${DARK.button}!important}
.button-text{color:${DARK.onButton}!important}`;

export function renderHtml({ subject, preview, heading, body, action, code, note, notYou, reason }: Message): string {
  const content = [
    `<h1 class="ink" style="margin:0 0 16px;${FONT};font-size:24px;font-weight:700;line-height:1.25;color:${LIGHT.ink}">${escape(heading)}</h1>`,
    ...body.map((line) => paragraph(line)),
    action && button(action),
    code && codeBox(code),
    note && small(note),
    action && fallback(action.url),
    notYou && small(notYou),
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
@media (prefers-color-scheme:dark){${darkRules}
}</style>
</head>
<body class="page" style="margin:0;padding:0;background:${LIGHT.page}">
<div style="display:none;max-height:0;overflow:hidden">${escape(preview)}</div>
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.page}" style="background:${LIGHT.page}"><tr><td align="center" style="padding:32px 16px">
<!--[if mso]><table role="presentation" width="520" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;text-align:left">
<tr><td class="ink" style="padding:0 0 16px;${FONT};font-size:22px;font-weight:800;letter-spacing:-1px;color:${LIGHT.ink}">off roast</td></tr>
<tr><td class="card" bgcolor="${LIGHT.card}" style="padding:28px 28px 12px;background:${LIGHT.card};border:1px solid ${LIGHT.line};border-radius:6px">
${content.filter(Boolean).join("\n")}
</td></tr>
<tr><td class="muted" style="padding:16px 0 0;${FONT};font-size:13px;line-height:1.5;color:${LIGHT.muted}">${escape(reason)}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;
}

export const render = (message: Message) => ({ subject: message.subject, text: renderText(message), html: renderHtml(message) });
