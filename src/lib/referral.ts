/** The code in a link such as /?ref=reddit, or null when there isn't a usable one. */
export function referralCode(value: string | null | undefined): string | null {
  const code = value?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(code) ? code : null;
}
