import { WORDMARK } from "../shared/brand";
import type { Family } from "../shared/schemas";
import { houseLotHeadline, type RewindReport } from "./rewind";
import { compareFamilies, FAMILY_TONE, type FamilyTone, formatWeight, plural } from "./ui";

// Canvas can't read CSS variables for a fixed light export, so these mirror the light tokens in global.css (test/rewind-card-palette.test.ts keeps them in step).
export const TONE_HEX: Record<FamilyTone, { fg: string; bg: string; bar: string }> = {
  pink: { fg: "#8c1f6e", bg: "#f6d8f0", bar: "#c94fa6" },
  red: { fg: "#a82924", bg: "#fae1df", bar: "#d6453d" },
  orange: { fg: "#8a3f1c", bg: "#ffcfb3", bar: "#e36a25" },
  apricot: { fg: "#994500", bg: "#fde7ce", bar: "#eb9a33" },
  yellow: { fg: "#6b5700", bg: "#f7f0cd", bar: "#d4a914" },
  olive: { fg: "#4b6114", bg: "#eaf0d1", bar: "#7ea12a" },
  green: { fg: "#216b40", bg: "#dcf0e4", bar: "#3c9a62" },
  purple: { fg: "#643ba3", bg: "#ece3f8", bar: "#8b60cc" },
  brown: { fg: "#633b24", bg: "#ead9cb", bar: "#8f5c3e" },
  slate: { fg: "#4a5560", bg: "#e4e9ee", bar: "#a3afba" },
};

export const LIGHT_HEX = { surface: "#ffffff", sunken: "#f2f1ee", ink: "#14120f", muted: "#56514a", line: "#dedcd7" };

// The 1080px export is about 2.5x a phone screen, so app radii scale with it.
const RADIUS = { control: 15, chip: 10 };

const FAMILY_HEX = Object.fromEntries(
  (Object.entries(FAMILY_TONE) as [Family, FamilyTone][]).map(([family, tone]) => [family, TONE_HEX[tone]]),
) as Record<Family, { fg: string; bg: string; bar: string }>;

const WORDMARK_RATIO = 4076 / 870;

async function loadWordmark(height: number): Promise<HTMLImageElement | null> {
  try {
    const res = await fetch(WORDMARK);
    if (!res.ok) return null;
    const svg = (await res.text()).replace("<svg ", `<svg width="${Math.round(height * WORDMARK_RATIO)}" height="${height}" `);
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

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return `${trimmed}…`;
}

export function canShareRewindCard(): boolean {
  if (typeof navigator === "undefined" || typeof File === "undefined") return false;
  try {
    return Boolean(navigator.canShare?.({ files: [new File([], "rewind.png", { type: "image/png" })] }));
  } catch {
    return false;
  }
}

interface LegendLayout {
  rows: number;
  items: { label: string; share: string; fg: string; bg: string; bar: string; x: number; w: number; row: number }[];
}

function measureLegend(
  ctx: CanvasRenderingContext2D,
  families: RewindReport["flavorFamilies"],
  innerX: number,
  innerW: number,
  font: string,
): LegendLayout {
  const dotR = 5;
  const padX = 12;
  const itemGap = 10;
  let lx = innerX;
  let row = 0;
  const items: LegendLayout["items"] = [];

  for (const fam of families) {
    const share = `${fam.share}%`;
    ctx.font = `500 19px ${font}`;
    const labelW = ctx.measureText(fam.label).width;
    ctx.font = `400 18px ${font}`;
    const shareW = ctx.measureText(share).width;
    const itemW = padX * 2 + dotR * 2 + 8 + labelW + 8 + shareW;
    if (lx > innerX && lx + itemW > innerX + innerW) {
      lx = innerX;
      row += 1;
    }
    const hex = FAMILY_HEX[fam.family];
    items.push({ label: fam.label, share, fg: hex.fg, bg: hex.bg, bar: hex.bar, x: lx, w: itemW, row });
    lx += itemW + itemGap;
  }

  return { rows: items.length ? row + 1 : 0, items };
}

async function renderRewindCardBlob(report: RewindReport): Promise<Blob> {
  if (typeof document === "undefined") throw new Error("PNG export is only available in the browser.");
  if ("fonts" in document) {
    try {
      await document.fonts.ready;
    } catch {
      // fall through with system sans
    }
  }

  const width = 1080;
  const pad = 56;
  const cardW = width - pad * 2;
  const innerX = pad + 64;
  const innerW = cardW - 128;
  const font = '"Schibsted Grotesk Variable", system-ui, -apple-system, sans-serif';

  const measureCanvas = document.createElement("canvas");
  const mctx = measureCanvas.getContext("2d");
  if (!mctx) throw new Error("Could not initialize canvas for PNG export.");

  const hasHouseLot = Boolean(report.topRoasters[0] || report.topOrigins[0]);
  const lotRoaster = report.topRoasters[0]?.name ?? "";
  const headline = houseLotHeadline(report);
  const showRoasterLine = Boolean(lotRoaster && lotRoaster !== headline);

  mctx.font = `500 22px ${font}`;
  const fittingNotes: { name: string; family: Family | null; boxW: number }[] = [];
  let chipMeasureX = 0;
  for (const note of report.topNotes.slice(0, 4)) {
    const label = fitText(mctx, note.name, innerW - 96);
    const boxW = mctx.measureText(label).width + 28;
    if (chipMeasureX > 0 && chipMeasureX + boxW > innerW - 64) break;
    fittingNotes.push({ name: label, family: note.family, boxW });
    chipMeasureX += boxW + 10;
  }

  const lotHeadlineOffset = showRoasterLine ? 92 : 62;
  const lotH = fittingNotes.length > 0 ? lotHeadlineOffset + 82 : lotHeadlineOffset + 32;

  const orderedFamilies = [...report.flavorFamilies].sort((a, b) => compareFamilies(a.family, b.family));
  const hasSpectrum = orderedFamilies.length > 0;
  const legend = hasSpectrum ? measureLegend(mctx, orderedFamilies, innerX, innerW, font) : { rows: 0, items: [] };
  const legendH = legend.rows > 0 ? 18 + legend.rows * 34 + (legend.rows - 1) * 10 + 8 : 0;

  let contentH = 76 + 44 + 34; // header + persona + rule
  if (hasHouseLot) contentH += 44 + 18 + lotH + 40; // section lead + gap + house lot + spacing
  else contentH += 36;
  contentH += 92 + 34 + 90 + 36; // 3-col top row + gap + 4-col second row + spacing
  if (hasSpectrum) contentH += 34 + 22 + 22 + legendH + 36; // rule + label + bar + legend + spacing
  contentH += 88; // footer band

  const cardH = contentH;
  const height = cardH + pad * 2;
  const scale = 2;

  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not initialize canvas for PNG export.");
  const wordmark = await loadWordmark(28);
  ctx.scale(scale, scale);

  const { surface: paper, sunken, ink, muted, line } = LIGHT_HEX;

  ctx.fillStyle = sunken;
  ctx.fillRect(0, 0, width, height);

  const cardX = pad;
  const cardY = pad;
  ctx.fillStyle = paper;
  roundRectPath(ctx, cardX, cardY, cardW, cardH, RADIUS.control);
  ctx.fill();
  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.stroke();

  let y = cardY + 76;

  // Header
  ctx.fillStyle = ink;
  ctx.font = `700 46px ${font}`;
  ctx.fillText(`${report.year} Tasting Card`, innerX, y);

  y += 42;
  const personaText = report.persona.title;
  ctx.font = `600 22px ${font}`;
  const personaW = ctx.measureText(personaText).width + 28;
  const personaColors = report.persona.dominantFamily
    ? FAMILY_HEX[report.persona.dominantFamily]
    : { fg: ink, bg: sunken };
  ctx.fillStyle = personaColors.bg;
  roundRectPath(ctx, innerX, y - 26, Math.min(personaW, innerW), 38, RADIUS.chip);
  ctx.fill();
  ctx.fillStyle = personaColors.fg;
  ctx.fillText(fitText(ctx, personaText, innerW - 28), innerX + 14, y);

  y += 36;
  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, y);
  ctx.lineTo(innerX + innerW, y);
  ctx.stroke();

  // House lot
  if (hasHouseLot) {
    y += 44;
    ctx.fillStyle = ink;
    ctx.font = `600 24px ${font}`;
    ctx.fillText(`If ${report.year} were a single bag`, innerX, y);

    y += 18;
    ctx.fillStyle = sunken;
    roundRectPath(ctx, innerX, y, innerW, lotH, RADIUS.control);
    ctx.fill();
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.stroke();

    if (showRoasterLine) {
      ctx.fillStyle = muted;
      ctx.font = `500 22px ${font}`;
      ctx.fillText(fitText(ctx, lotRoaster, innerW - 64), innerX + 32, y + 46);
    }

    ctx.fillStyle = ink;
    ctx.font = `700 38px ${font}`;
    ctx.fillText(fitText(ctx, headline, innerW - 64), innerX + 32, y + lotHeadlineOffset);

    if (fittingNotes.length > 0) {
      let chipX = innerX + 32;
      const chipY = y + lotHeadlineOffset + 24;
      ctx.font = `500 22px ${font}`;
      for (const note of fittingNotes) {
        const colors = note.family ? FAMILY_HEX[note.family] : { fg: muted, bg: paper };
        ctx.fillStyle = colors.bg;
        roundRectPath(ctx, chipX, chipY, note.boxW, 40, RADIUS.chip);
        ctx.fill();
        if (!note.family) {
          ctx.strokeStyle = line;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.fillStyle = colors.fg;
        ctx.fillText(note.name, chipX + 14, chipY + 28);
        chipX += note.boxW + 10;
      }
    }

    y += lotH + 40;
  } else {
    y += 36;
  }

  // Metrics
  const cols = [
    { label: "Bags logged", value: report.totalBags.toLocaleString("en-US") },
    { label: "Total coffee", value: formatWeight(report.totalGrams) },
    { label: "Est. cups (15g)", value: `~${report.estimatedCups.toLocaleString("en-US")}` },
  ];
  const colW = innerW / 3;
  cols.forEach((col, i) => {
    const cx = innerX + i * colW;
    ctx.fillStyle = muted;
    ctx.font = `400 21px ${font}`;
    ctx.fillText(col.label, cx, y + 22);
    ctx.fillStyle = ink;
    ctx.font = `700 44px ${font}`;
    ctx.fillText(fitText(ctx, col.value, colW - 20), cx, y + 74);
  });

  y += 92 + 34;

  const milestones = [
    { label: "Roasters", value: report.uniqueRoasters.toLocaleString("en-US") },
    { label: "Origins", value: report.uniqueOrigins.toLocaleString("en-US") },
    {
      label: "Peak month",
      value: report.peakMonth ? `${report.peakMonth.label}, ${plural(report.peakMonth.bags, "bag")}` : "—",
    },
    { label: "Finished", value: `${report.states.empty} / ${report.totalBags}` },
  ];
  const qW = innerW / 4;
  milestones.forEach((m, i) => {
    const mx = innerX + i * qW;
    ctx.fillStyle = muted;
    ctx.font = `400 20px ${font}`;
    ctx.fillText(m.label, mx, y + 20);
    ctx.fillStyle = ink;
    ctx.font = `600 28px ${font}`;
    ctx.fillText(fitText(ctx, m.value, qW - 18), mx, y + 58);
  });

  y += 90 + 36;

  // Flavor spectrum
  if (hasSpectrum) {
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(innerX, y);
    ctx.lineTo(innerX + innerW, y);
    ctx.stroke();

    y += 36;
    ctx.fillStyle = muted;
    ctx.font = `500 20px ${font}`;
    ctx.fillText("Flavor spectrum", innerX, y);
    ctx.textAlign = "right";
    ctx.fillText(plural(report.uniqueTastingNotes, "tasting note"), innerX + innerW, y);
    ctx.textAlign = "left";

    y += 18;
    const barH = 22;
    const segGap = 4;
    const totalHits = Math.max(1, orderedFamilies.reduce((s, f) => s + f.bags, 0));
    const usableW = Math.max(1, innerW - segGap * Math.max(0, orderedFamilies.length - 1));
    ctx.save();
    roundRectPath(ctx, innerX, y, innerW, barH, 6);
    ctx.clip();
    let bx = innerX;
    for (let i = 0; i < orderedFamilies.length; i++) {
      const fam = orderedFamilies[i];
      const segW = i === orderedFamilies.length - 1 ? innerX + innerW - bx : (fam.bags / totalHits) * usableW;
      ctx.fillStyle = FAMILY_HEX[fam.family].bar;
      ctx.fillRect(bx, y, Math.max(1, segW), barH);
      bx += segW + segGap;
    }
    ctx.restore();

    const dotR = 5;
    const pillH = 34;
    for (const item of legend.items) {
      const py = y + barH + 18 + item.row * (pillH + 10);
      ctx.fillStyle = item.bg;
      roundRectPath(ctx, item.x, py, item.w, pillH, 6);
      ctx.fill();

      ctx.fillStyle = item.bar;
      ctx.beginPath();
      ctx.arc(item.x + 12 + dotR, py + pillH / 2, dotR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = item.fg;
      ctx.font = `500 19px ${font}`;
      const labelX = item.x + 12 + dotR * 2 + 8;
      ctx.fillText(item.label, labelX, py + 23);
      const labelW = ctx.measureText(item.label).width;

      ctx.save();
      ctx.globalAlpha = 0.78;
      ctx.font = `400 18px ${font}`;
      ctx.fillText(item.share, labelX + labelW + 8, py + 23);
      ctx.restore();
    }
  }

  // Footer
  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(innerX, cardY + cardH - 84);
  ctx.lineTo(innerX + innerW, cardY + cardH - 84);
  ctx.stroke();

  ctx.fillStyle = muted;
  ctx.font = `500 21px ${font}`;
  const markH = 28;
  const footerMidY = cardY + cardH - 44;
  ctx.textBaseline = "middle";
  if (wordmark) ctx.drawImage(wordmark, innerX, footerMidY - markH / 2, Math.round(markH * WORDMARK_RATIO), markH);
  else ctx.fillText("Off Roast", innerX, footerMidY);
  ctx.textAlign = "right";
  ctx.fillText("offroast.app", innerX + innerW, footerMidY);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not encode PNG image."))), "image/png");
  });
}

export async function downloadRewindCardPng(report: RewindReport): Promise<void> {
  const blob = await renderRewindCardBlob(report);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `off-roast-rewind-${report.year}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareRewindCardPng(report: RewindReport): Promise<boolean> {
  const blob = await renderRewindCardBlob(report);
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
