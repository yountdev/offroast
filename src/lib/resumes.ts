const MINUTE = 60_000;

/** "in about 5 hours", for when the reader's time zone isn't known. */
export function resumesIn(until: string, now = Date.now()) {
  const hours = Math.ceil((Date.parse(until) - now) / (60 * MINUTE));
  return hours <= 1 ? "in about an hour" : `in about ${hours} hours`;
}

/** "after 10:44 AM tomorrow", in the reader's own time zone unless one is given. Rounds up, so it's never too early. */
export function resumesAt(until: string, now = Date.now(), timeZone?: string) {
  const at = new Date(Math.ceil(Date.parse(until) / MINUTE) * MINUTE);
  const day = (time: number | Date) => new Intl.DateTimeFormat("en-CA", { timeZone }).format(time);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone })
    .format(at)
    .replace(/\s/, "\u00a0");
  return `after ${time}${day(at) === day(now) ? " today" : " tomorrow"}`;
}
