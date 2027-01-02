import { actions } from "../../lib/client";
import type { TagRef } from "../../lib/db/bags";
import { FAMILY_TONE } from "../../lib/ui";
import type { PickerOption } from "./types";

let cachedOptions: PickerOption[] | null = null;
let inFlight: Promise<PickerOption[] | null> | null = null;

function toPickerOption(tag: { name: string; family: TagRef["family"] }): PickerOption {
  return { name: tag.name, tone: tag.family ? FAMILY_TONE[tag.family] : null };
}

export function getCachedTastingNoteOptions(): PickerOption[] | null {
  return cachedOptions;
}

export async function loadTastingNoteOptions(): Promise<PickerOption[] | null> {
  if (cachedOptions) return cachedOptions;
  if (!inFlight) {
    inFlight = Promise.resolve()
      .then(() => actions.options?.list?.())
      .then((res) => {
        if (!res || res.error || !res.data?.tags) return null;
        const notes = res.data.tags.filter((tag) => tag.kind === "tasting_note").map(toPickerOption);
        cachedOptions = notes;
        return notes;
      })
      .catch(() => null)
      .finally(() => {
        inFlight = null;
      });
  }
  return inFlight;
}

export function mergeTastingNoteOptions(tags: TagRef[]): PickerOption[] {
  const byLower = new Map<string, PickerOption>();
  for (const opt of cachedOptions ?? []) {
    byLower.set(opt.name.toLocaleLowerCase(), opt);
  }
  for (const tag of tags) {
    byLower.set(tag.name.toLocaleLowerCase(), toPickerOption(tag));
  }
  const merged = [...byLower.values()];
  if (cachedOptions) cachedOptions = merged;
  return merged;
}

/** @internal */
export function resetTastingNoteOptionsCache() {
  cachedOptions = null;
  inFlight = null;
}
