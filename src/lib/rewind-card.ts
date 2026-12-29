import { WORDMARK } from "../shared/brand";
import type { Family } from "../shared/schemas";
import { DEFAULT_CURRENCY } from "../shared/cost";
import { buildRewindReceipt, type RewindReceipt, type RewindReport } from "./rewind";
import { FAMILY_TONE, type FamilyTone } from "./ui";

// Canvas can't read CSS variables for a fixed light export, so these mirror the light tokens in global.css (test/rewind-card-palette.test.ts keeps them in step).
export const TONE_HEX: Record<FamilyTone, { fg: string; bg: string; bar: string }> = {
  pink: { fg: "#8c1f6e", bg: "#f6d8f0", bar: "#c94fa6" },
  red: { fg: "#a82924", bg: "#fae1df", bar: "#d6453d" },
  orange: { fg: "#8a3f1c", bg: "#ffcfb3", bar: "#e36a25" },
  apricot: { fg: "#994500", bg: "#fde7ce", bar: "#c97512" },
  yellow: { fg: "#6b5700", bg: "#f7f0cd", bar: "#a88500" },
  olive: { fg: "#4b6114", bg: "#eaf0d1", bar: "#759624" },
  green: { fg: "#216b40", bg: "#dcf0e4", bar: "#3c9a62" },
  purple: { fg: "#643ba3", bg: "#ece3f8", bar: "#8b60cc" },
  brown: { fg: "#633b24", bg: "#ead9cb", bar: "#8f5c3e" },
  slate: { fg: "#4a5560", bg: "#e4e9ee", bar: "#7d8a96" },
};

export const LIGHT_HEX = { surface: "#ffffff", sunken: "#f2f1ee", ink: "#14120f", muted: "#56514a", line: "#dedcd7" };

const FAMILY_HEX = Object.fromEntries(
  (Object.entries(FAMILY_TONE) as [Family, FamilyTone][]).map(([family, tone]) => [family, TONE_HEX[tone]]),
) as Record<Family, { fg: string; bg: string; bar: string }>;

const WORDMARK_RATIO = 4076 / 870;

async function loadWordmark(height: number): Promise<HTMLImageElement | null> {
  try {
    const res = await fetch(WORDMARK);
    if (!res.ok) return null;
    const svg = (await res.text()).replace(
      "<svg ",
      `<svg width="${Math.round(height * WORDMARK_RATIO)}" height="${height}" `,
    );
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function mixHex(a: string, b: string, amount: number): string {
  const channel = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  const mixed = [0, 1, 2].map((i) => Math.round(channel(a, i) * amount + channel(b, i) * (1 - amount)));
  return `#${mixed.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

const FONT = '"Schibsted Grotesk Variable", system-ui, -apple-system, sans-serif';
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';
const WIDTH = 1080;
const STORY_HEIGHT = 1920;
const PAPER_X = 120;
const PAPER_W = WIDTH - PAPER_X * 2;
const PAPER_PAD = 56;
const TOOTH_W = 30;
const TOOTH_H = 15;
const PAPER = "#fffdf8";
const PEN = "#bd4223";
const SAFE_TOP = 220;

function paperPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const teeth = Math.floor(w / TOOTH_W);
  const step = w / teeth;
  ctx.beginPath();
  ctx.moveTo(x, y + TOOTH_H);
  for (let i = 0; i < teeth; i++) {
    ctx.lineTo(x + step * i + step / 2, y);
    ctx.lineTo(x + step * (i + 1), y + TOOTH_H);
  }
  ctx.lineTo(x + w, y + h - TOOTH_H);
  for (let i = teeth; i > 0; i--) {
    ctx.lineTo(x + step * i - step / 2, y + h);
    ctx.lineTo(x + step * (i - 1), y + h - TOOTH_H);
  }
  ctx.closePath();
}

function rule(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, dashed: boolean) {
  ctx.save();
  ctx.strokeStyle = LIGHT_HEX.ink;
  ctx.lineWidth = 3;
  if (dashed) ctx.setLineDash([10, 8]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.stroke();
  ctx.restore();
}

function wrapWords(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxWidth) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines.map((l) => fitText(ctx, l, maxWidth));
}

/** Draws a label and a right-aligned value that wraps onto extra lines; returns how many extra lines it used. */
function receiptLine(
  ctx: CanvasRenderingContext2D,
  label: string,
  value: string,
  x: number,
  y: number,
  w: number,
  lineH: number,
): number {
  ctx.fillStyle = LIGHT_HEX.ink;
  ctx.font = `400 28px ${MONO}`;
  const left = label.toUpperCase();
  ctx.fillText(left, x, y);
  const leftW = ctx.measureText(left).width;
  ctx.font = `400 34px ${MONO}`;
  ctx.textAlign = "right";
  const fits = ctx.measureText(value).width <= w - leftW - 36;
  const lines = fits ? [value] : wrapWords(ctx, value, w - leftW - 36).slice(0, 2);
  lines.forEach((l, n) => {
    ctx.fillText(l, x + w, y + n * lineH);
  });
  ctx.textAlign = "left";
  return lines.length - 1;
}

function penCircle(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const px = (v: number) => x + (v / 280) * w;
  const py = (v: number) => y + (v / 98) * h;
  ctx.save();
  ctx.strokeStyle = PEN;
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(px(194), py(10));
  ctx.bezierCurveTo(px(137), py(-3), px(8), py(11), px(7), py(54));
  ctx.bezierCurveTo(px(6), py(100), px(271), py(108), px(273), py(44));
  ctx.bezierCurveTo(px(275), py(5), px(147), py(-1), px(72), py(19));
  ctx.stroke();
  ctx.restore();
}

/** Draws the title, the receipt and the footer from `top`; returns the bottom edge and the paper's height. */
function paintReceipt(
  ctx: CanvasRenderingContext2D,
  report: RewindReport,
  receipt: RewindReceipt,
  wordmark: HTMLImageElement | null,
  top: number,
  paperH: number | null,
): { bottom: number; paperH: number } {
  const { ink, muted } = LIGHT_HEX;
  const cx = WIDTH / 2;
  const x = PAPER_X + PAPER_PAD;
  const w = PAPER_W - PAPER_PAD * 2;
  const LINE = 46;
  let y = top;

  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  ctx.font = `800 92px ${FONT}`;
  ctx.letterSpacing = "-2px";
  ctx.fillText(fitText(ctx, `Your ${report.year} in coffee`, WIDTH - 100), cx, y + 82);
  ctx.letterSpacing = "0px";
  ctx.font = `700 58px ${MONO}`;
  ctx.fillText("itemized", cx, y + 82 + 76);
  y += 82 + 76 + 52;
  ctx.textAlign = "left";

  const paperTop = y;
  if (paperH !== null) {
    ctx.fillStyle = PAPER;
    paperPath(ctx, PAPER_X, paperTop, PAPER_W, paperH);
    ctx.fill();
  }
  y += TOOTH_H + 36;

  const markH = 42;
  const markW = Math.round(markH * WORDMARK_RATIO);
  if (wordmark) ctx.drawImage(wordmark, cx - markW / 2, y, markW, markH);
  else {
    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    ctx.font = `900 42px ${FONT}`;
    ctx.fillText("off roast", cx, y + 36);
    ctx.textAlign = "left";
  }
  y += markH;

  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  ctx.font = `700 36px ${MONO}`;
  ctx.fillText(`HOUSE LOT ${report.year}`, cx, y + 58);
  y += 58;
  ctx.font = `400 30px ${MONO}`;
  ctx.fillText(fitText(ctx, receipt.lead, w), cx, y + 42);
  y += 42;
  if (receipt.range) {
    ctx.fillStyle = muted;
    ctx.fillText(fitText(ctx, receipt.range, w), cx, y + 38);
    y += 38;
  }
  ctx.textAlign = "left";

  const sectionRule = () => {
    y += 26;
    rule(ctx, x, y, w, true);
    y += 8;
  };
  sectionRule();
  for (const line of receipt.lot) {
    y += LINE;
    y += receiptLine(ctx, line.label, line.value, x, y, w, LINE) * LINE;
  }
  if (receipt.lot.length > 0) sectionRule();
  if (receipt.notes.length > 0) {
    y += LINE;
    ctx.fillStyle = muted;
    ctx.font = `400 28px ${MONO}`;
    ctx.fillText("TOP NOTES", x, y);
    ctx.textAlign = "right";
    ctx.fillText("BAGS", x + w, y);
    ctx.textAlign = "left";
    ctx.font = `400 34px ${MONO}`;
    for (const note of receipt.notes) {
      y += LINE;
      ctx.fillStyle = note.family ? FAMILY_HEX[note.family].bar : LIGHT_HEX.line;
      ctx.fillRect(x, y - 25, 26, 26);
      ctx.fillStyle = ink;
      const count = String(note.bags);
      ctx.textAlign = "right";
      ctx.fillText(count, x + w, y);
      ctx.textAlign = "left";
      ctx.fillText(fitText(ctx, note.name, w - 40 - ctx.measureText(count).width - 36), x + 40, y);
    }
    sectionRule();
  }

  if (receipt.items.length > 0) {
    ctx.font = `400 34px ${MONO}`;
    const qtyW = Math.max(
      ctx.measureText("QTY").width,
      ...receipt.items.map((item) => ctx.measureText(item.qty).width),
    );
    const gap = ctx.measureText("   ").width;
    y += LINE;
    ctx.fillStyle = muted;
    ctx.font = `400 28px ${MONO}`;
    ctx.fillText("QTY", x, y);
    ctx.fillText("ITEM", x + qtyW + gap, y);
    ctx.fillStyle = ink;
    ctx.font = `400 34px ${MONO}`;
    for (const item of receipt.items) {
      y += LINE;
      ctx.textAlign = "right";
      ctx.fillText(item.qty, x + qtyW, y);
      ctx.textAlign = "left";
      ctx.fillText(fitText(ctx, item.label, w - qtyW - gap), x + qtyW + gap, y);
    }
  }
  if (receipt.totals.length > 0) {
    if (receipt.items.length > 0) sectionRule();
    for (const line of receipt.totals) {
      y += LINE;
      y += receiptLine(ctx, line.label, line.value, x, y, w, LINE) * LINE;
    }
  }

  const doubleRule = (ry: number) => {
    ctx.fillStyle = ink;
    ctx.fillRect(x, ry, w, 3);
    ctx.fillRect(x, ry + 7, w, 3);
  };
  y += 30;
  doubleRule(y);
  y += 66;
  ctx.fillStyle = ink;
  ctx.font = `700 30px ${MONO}`;
  ctx.fillText("EST. CUPS (15g)", x, y);
  ctx.font = `700 50px ${MONO}`;
  ctx.textAlign = "right";
  ctx.fillText(receipt.cups, x + w, y + 4);
  ctx.textAlign = "left";
  const cupsW = ctx.measureText(receipt.cups).width;
  penCircle(ctx, x + w - cupsW - 40, y - 52, cupsW + 62, 74);
  y += 30;
  doubleRule(y);
  y += 10;

  if (receipt.barcode) {
    y += 32;
    const barH = 78;
    const barGap = 2;
    const monthGap = 9;
    const bars = receipt.barcode.groups.flatMap((g) => g.bars);
    const gaps =
      (bars.length - receipt.barcode.groups.length) * barGap + (receipt.barcode.groups.length - 1) * monthGap;
    const weightTotal = bars.reduce((n, b) => n + b.weight, 0);
    const unit = Math.min(9, Math.max(0, w - gaps) / weightTotal);
    let bx = x + (w - (weightTotal * unit + gaps)) / 2;
    ctx.fillStyle = ink;
    receipt.barcode.groups.forEach((group, g) => {
      if (g > 0) bx += monthGap - barGap;
      for (const bar of group.bars) {
        const bw = Math.max(1, bar.weight * unit);
        ctx.fillRect(bx, y, bw, barH);
        bx += bw + barGap;
      }
    });
    y += barH;
  }

  y += 52;
  ctx.textAlign = "center";
  ctx.fillStyle = ink;
  ctx.font = `700 30px ${MONO}`;
  ctx.fillText("THANK YOU", cx, y);
  ctx.textAlign = "left";

  y += 34 + TOOTH_H;
  const height = y - paperTop;
  y += 56;
  ctx.textAlign = "center";
  ctx.fillStyle = muted;
  ctx.font = `500 28px ${FONT}`;
  ctx.fillText("offroast.app", cx, y);
  ctx.textAlign = "left";
  return { bottom: y + 16, paperH: height };
}

async function renderRewindCardBlob(
  report: RewindReport,
  spendCents: number | null,
  currency: string = DEFAULT_CURRENCY,
): Promise<Blob> {
  if (typeof document === "undefined") throw new Error("PNG export is only available in the browser.");
  if ("fonts" in document) {
    try {
      await document.fonts.ready;
    } catch {
      // fall through with system sans
    }
  }

  const receipt = buildRewindReceipt(report, spendCents, currency);
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) throw new Error("Could not initialize canvas for PNG export.");
  const layout = paintReceipt(measure, report, receipt, null, 0, null);
  const fit = Math.min(1, (STORY_HEIGHT - SAFE_TOP - 120) / layout.bottom);
  const top = Math.max(SAFE_TOP, Math.round((STORY_HEIGHT - layout.bottom * fit) / 2));
  const height = STORY_HEIGHT;

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not initialize canvas for PNG export.");
  const wordmark = await loadWordmark(44);
  ctx.scale(scale, scale);

  const topFamily = receipt.notes[0]?.family;
  ctx.fillStyle = topFamily ? mixHex(FAMILY_HEX[topFamily].bar, LIGHT_HEX.sunken, 0.24) : LIGHT_HEX.sunken;
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.translate((WIDTH * (1 - fit)) / 2, top);
  ctx.scale(fit, fit);
  paintReceipt(ctx, report, receipt, wordmark, 0, layout.paperH);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode PNG image."))), "image/png");
  });
}

export function canShareRewindCard(): boolean {
  if (typeof navigator === "undefined" || typeof File === "undefined") return false;
  try {
    return Boolean(navigator.canShare?.({ files: [new File([], "rewind.png", { type: "image/png" })] }));
  } catch {
    return false;
  }
}

export async function downloadRewindCardPng(
  report: RewindReport,
  spendCents: number | null = null,
  currency: string = DEFAULT_CURRENCY,
): Promise<void> {
  const blob = await renderRewindCardBlob(report, spendCents, currency);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `off-roast-rewind-${report.year}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareRewindCardPng(
  report: RewindReport,
  spendCents: number | null = null,
  currency: string = DEFAULT_CURRENCY,
): Promise<boolean> {
  const blob = await renderRewindCardBlob(report, spendCents, currency);
  const file = new File([blob], `off-roast-rewind-${report.year}.png`, { type: "image/png" });
  if (typeof navigator === "undefined" || !navigator.canShare?.({ files: [file] })) {
    throw new Error("Native sharing is not supported in this browser.");
  }
  try {
    await navigator.share({ files: [file] });
    return true;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return false;
    throw err;
  }
}
