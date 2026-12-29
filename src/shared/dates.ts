export const HOME_TIME_ZONE = "America/New_York";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const MAX_TIME_ZONE_CACHE_SIZE = 500;

const dateFormatters = new Map<string, Intl.DateTimeFormat>();
const hourFormatters = new Map<string, Intl.DateTimeFormat>();

function cachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  create: (tz: string) => Intl.DateTimeFormat,
): Intl.DateTimeFormat {
  let fmt = cache.get(timeZone);
  if (fmt) return fmt;
  // Construct before mutating the cache so invalid time zones throw RangeError without occupying a slot.
  fmt = create(timeZone);
  if (cache.size >= MAX_TIME_ZONE_CACHE_SIZE) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(timeZone, fmt);
  return fmt;
}

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export function todayIn(timeZone: string = HOME_TIME_ZONE, now: Date = new Date()): string {
  return cachedFormatter(
    dateFormatters,
    timeZone,
    (tz) =>
      new Intl.DateTimeFormat("en-CA", {
        timeZone: tz,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }),
  ).format(now);
}

export function localHourIn(timeZone: string, now: number | Date = Date.now()): number {
  return Number(
    cachedFormatter(
      hourFormatters,
      timeZone,
      (tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }),
    ).format(now),
  );
}

/** @internal */
export function resetDateTimeFormatCaches(): void {
  dateFormatters.clear();
  hourFormatters.clear();
}

export function daysBetween(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) throw new RangeError(`Invalid date: ${from} or ${to}`);
  return Math.round((end - start) / DAY_MS);
}

export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}
