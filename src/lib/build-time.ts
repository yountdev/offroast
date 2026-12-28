export function formatBuildTime(iso: string, locale?: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  });
}

export function localizeBuildTimes(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLTimeElement>("time[data-build-time]")) {
    const iso = el.dateTime || el.getAttribute("datetime");
    if (!iso) continue;
    const formatted = formatBuildTime(iso);
    if (formatted !== iso) el.textContent = formatted;
  }
}
