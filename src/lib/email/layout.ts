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
  /** The last line: who it was sent to, or what it's about. */
  footer: string;
  /** For sign-in and sign-up. Account and security notices leave it out. */
  sunset?: boolean;
}

// Brand direction F. The colors match DESIGN.md, since emails can't use the app's CSS.
const LIGHT = {
  page: "#f2f1ee",
  card: "#ffffff",
  ink: "#14120f",
  muted: "#56514a",
  line: "#dedcd7",
  button: "#9a4a1f",
  onButton: "#ffffff",
  sunset: ["#d2482b", "#8a2338", "#5a1324"],
};
const DARK = {
  page: "#23211e",
  card: "#121110",
  ink: "#f1eee9",
  muted: "#b6b0a6",
  line: "#34312c",
  button: "#e08a55",
  onButton: "#181715",
  sunset: ["#7d2f1f", "#541726", "#320b16"],
};
const FONT = "font-family:system-ui,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif";

const encode = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const escapeHtml = (text: string) => encode(text.replace(/'/g, "’"));
const spaced = (code: string) => `${code.slice(0, 4)} ${code.slice(4)}`;

export function renderText({ heading, body, action, code, note, notYou, footer }: Message): string {
  const main = [heading, ...body, action && `${action.label}:\n${action.url}`, code, note, notYou];
  return `${main.filter(Boolean).join("\n\n")}\n\n--\n${footer}\nOff Roast\n`;
}

// Mail apps turn a plain address into a blue link, so each one is already a link in the color of the text around it.
const ADDRESS = /([^\s<>"@]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+)/u;
const addressLink = (address: string, color: string, className: string, decoration: string) => {
  const [name = "", domain = ""] = address.split("@");
  return `<a class="${className}" href="${encode(`mailto:${encodeURIComponent(name)}@${domain}`)}" style="color:${color};text-decoration:${decoration}">${encode(address)}</a>`;
};

const paragraph = (
  text: string,
  { size = 16, color = LIGHT.ink, className = "ink", decoration = "underline" } = {},
) => {
  const html = text
    .split(ADDRESS)
    .map((part, i) => (i % 2 ? addressLink(part, color, className, decoration) : escapeHtml(part)))
    .join("");
  return `<p class="${className}" style="margin:0 0 16px;${FONT};line-height:1.5;font-size:${size}px;color:${color}">${html.replace(/\n/g, "<br>")}</p>`;
};
const small = (text: string, decoration?: string) =>
  paragraph(text, { size: 14, color: LIGHT.muted, className: "muted", decoration });

// The padding sits on the cell because Outlook ignores it on links.
const button = ({ label, url }: NonNullable<Message["action"]>) => `
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px"><tr>
<td class="button" bgcolor="${LIGHT.button}" style="border-radius:6px;padding:13px 22px;background:${LIGHT.button}"><a class="button-text" href="${escapeHtml(url)}" style="${FONT};font-size:16px;font-weight:600;line-height:1.25;color:${LIGHT.onButton};text-decoration:none">${escapeHtml(label)}</a></td>
</tr></table>`;

const codeBox = (code: string) =>
  `<p class="page ink" style="margin:8px 0 24px;padding:16px 8px;border-radius:6px;background:${LIGHT.page};${FONT};font-size:28px;font-weight:700;line-height:1.25;letter-spacing:3px;text-align:center;color:${LIGHT.ink}">${escapeHtml(spaced(code))}</p>`;

// Stripes show in the picture's place when images are blocked. They stay clear of its sides and its see-through bottom edge, since Safari can leave a gap there.
const stripes = ([sky, hill, ground]: readonly string[]) =>
  `linear-gradient(${sky} 60%,${hill} 60%,${hill} 76%,${ground} 76%,${ground} 86%,transparent 86%)`;
// Outlook ignores the stripes, and 2016 and older can't show SVG, so it gets a plain color behind the picture.
const sunset = (origin: string) => `<tr>
<!--[if mso]><td bgcolor="${LIGHT.sunset[2]}" height="188" style="padding:0"><![endif]--><!--[if !mso]><!--><td style="padding:0;font-size:0;line-height:0"><!--<![endif]-->
<picture><source srcset="${origin}/brand/sunset-email-dark.svg" media="(prefers-color-scheme:dark)"><img class="sunset" src="${origin}/brand/sunset-email.svg" width="558" height="188" alt="" style="display:block;border:0;width:100%;height:auto;background:${stripes(LIGHT.sunset)} center/88% 100% no-repeat"></picture>
</td></tr>`;

// Gmail ignores the dark version, so the light one sits on a white plate that shows only on dark backgrounds. The plate reaches 8px past the text edge.
const logo = (origin: string) =>
  `<picture><source srcset="${origin}/brand/logo/wordmark-email-dark.svg" media="(prefers-color-scheme:dark)"><img class="ink" src="${origin}/brand/logo/wordmark-email.svg" width="136" height="40" alt="Off Roast" style="display:block;border:0;${FONT};font-size:20px;font-weight:800;letter-spacing:-0.5px;line-height:40px;text-indent:8px;color:${LIGHT.ink}"></picture>`;

const darkRules = `
.page{background:${DARK.page}!important}
.card{background:${DARK.card}!important;border-color:${DARK.line}!important}
.rule{border-color:${DARK.line}!important}
.ink{color:${DARK.ink}!important}
.muted{color:${DARK.muted}!important}
.button{background:${DARK.button}!important}
.button-text{color:${DARK.onButton}!important}
.sunset{background-image:${stripes(DARK.sunset)}!important}`;

export function renderHtml(
  { subject, heading, body, action, code, note, notYou, footer, sunset: showSunset }: Message,
  origin: string,
): string {
  const content = [
    `<h1 class="ink" style="margin:0 0 14px;${FONT};font-size:28px;font-weight:700;letter-spacing:-0.5px;line-height:1.15;color:${LIGHT.ink}">${escapeHtml(heading)}</h1>`,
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
<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">
<title>${escapeHtml(subject)}</title>
<style>:root{color-scheme:light dark}
a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
@media (max-width:480px){.gutter{padding:16px 12px!important}.pad{padding-left:20px!important;padding-right:20px!important}.logo{padding-left:12px!important}}
@media (prefers-color-scheme:dark){${darkRules}
}</style>
</head>
<body class="page" style="margin:0;padding:0;background:${LIGHT.page}">
<table role="presentation" class="page" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.page}" style="background:${LIGHT.page}"><tr><td class="gutter" align="center" style="padding:36px 20px">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.card}" style="max-width:560px;text-align:left;background:${LIGHT.card};border:1px solid ${LIGHT.line};border-radius:6px;border-collapse:separate;overflow:hidden">
<tr><td class="logo${showSunset ? "" : " rule"}" style="padding:13px 24px${showSunset ? "" : `;border-bottom:1px solid ${LIGHT.line}`}">${logo(origin)}</td></tr>
${showSunset ? sunset(origin) : ""}
<tr><td class="pad" style="padding:${showSunset ? 20 : 32}px 32px 8px">
${content.filter(Boolean).join("\n")}
</td></tr>
<tr><td class="pad" style="padding:0 32px 16px"><div class="rule" style="border-top:1px solid ${LIGHT.line};padding-top:18px">
${notYou ? `${small(notYou)}\n` : ""}${small(footer, "none")}
</div></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>
`;
}

/** `origin` is where the logo loads from. */
export const render = (message: Message, origin: string) => ({
  subject: message.subject,
  text: renderText(message),
  html: renderHtml(message, origin),
});
