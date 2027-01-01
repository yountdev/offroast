import { parseSettings, rewindFirstRoastQuery, settingsQuery, type Settings } from "./db/stats";
import { serviceModeQuery } from "./limits";
import { hasRewindHistory, isRewindSeason, rewindYearFor } from "./rewind-dates";

export interface AppLayoutData {
  appSettings: Settings;
  readOnly: boolean;
  showRewind: boolean;
  rewindYear: number;
}

/**
 * Loads all authenticated layout metadata (read-only mode
 * and any needed user settings and Rewind readiness) in a single D1 batch round trip.
 */
export async function loadAppLayout(
  db: D1Database,
  userId: number,
  today: string,
  options: { settings?: Settings; rewindInNav?: boolean } = {},
): Promise<AppLayoutData> {
  const rewindYear = rewindYearFor(today);
  const inSeason = isRewindSeason(today);
  const needSettings = options.settings === undefined;
  const needRewind =
    options.rewindInNav === undefined &&
    inSeason &&
    (needSettings || (options.settings!.rewind_enabled && options.settings!.rewind_dismissed !== rewindYear));

  const baseStatements: D1PreparedStatement[] = [serviceModeQuery(db)];
  const settingsIdx = needSettings ? baseStatements.push(settingsQuery(db, userId)) - 1 : -1;
  const rewindIdx = needRewind ? baseStatements.push(rewindFirstRoastQuery(db, userId)) - 1 : -1;

  const results = await db.batch(baseStatements);

  const readOnly = (results[0].results[0] as { value?: string } | undefined)?.value === "read_only";
  const appSettings =
    options.settings ?? parseSettings(results[settingsIdx].results as unknown as { key: string; value: string }[]);
  const showRewind =
    options.rewindInNav ??
    Boolean(
      inSeason &&
        appSettings.rewind_enabled &&
        appSettings.rewind_dismissed !== rewindYear &&
        rewindIdx >= 0 &&
        hasRewindHistory(
          (results[rewindIdx].results[0] as { first?: string | null } | undefined)?.first ?? null,
          today,
        ),
    );

  return { appSettings, readOnly, showRewind, rewindYear };
}
