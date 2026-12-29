const ISO_PREFIX = /^(\d{4})-(\d{2})-(\d{2})/;

/** Rewind stays hidden until the earliest roast date is more than this many days ago. */
export const REWIND_MIN_DAYS = 30;

export function rewindDaysRemaining(firstRoast: string | null, today: string): number | null {
  const first = firstRoast ? ISO_PREFIX.exec(firstRoast) : null;
  const now = ISO_PREFIX.exec(today);
  if (!first || !now) return null;
  const days = (Date.UTC(+now[1], +now[2] - 1, +now[3]) - Date.UTC(+first[1], +first[2] - 1, +first[3])) / 86_400_000;
  if (days > REWIND_MIN_DAYS) return 0;
  return REWIND_MIN_DAYS + 1 - Math.max(0, Math.floor(days));
}

export function hasRewindHistory(firstRoast: string | null, today: string): boolean {
  return rewindDaysRemaining(firstRoast, today) === 0;
}

export function isRewindSeason(today: string): boolean {
  const match = ISO_PREFIX.exec(today);
  if (!match) return false;
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month === 12 || (month === 1 && day <= 15);
}

export function rewindYearFor(today: string): number {
  const match = ISO_PREFIX.exec(today);
  if (!match) return new Date().getFullYear();
  const year = Number(match[1]);
  const month = Number(match[2]);
  return month === 1 ? year - 1 : year;
}
