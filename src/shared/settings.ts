/** Inclusive bounds for numeric account settings, shared between SettingsForm and settingsUpdate. */
export const SETTING_BOUNDS = {
  weekly_grams: { min: 1, max: 10_000 },
  other_threshold: { min: 0, max: 100 },
} as const;
