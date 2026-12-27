import type { BagState } from "./rest";

export type BagMenuIcon =
  "check-circle" | "package" | "scissors" | "box-arrow-up" | "snowflake" | "arrow-counter-clockwise" | "test-tube";

/** Literal Iconify classes so Tailwind retains every menu icon even when popovers are populated client-side. */
export const BAG_MENU_ICON_CLASS: Record<BagMenuIcon, string> = {
  "check-circle": "icon-[ph--check-circle-bold]",
  package: "icon-[ph--package-bold]",
  scissors: "icon-[ph--scissors-bold]",
  "box-arrow-up": "icon-[ph--box-arrow-up-bold]",
  snowflake: "icon-[ph--snowflake-bold]",
  "arrow-counter-clockwise": "icon-[ph--arrow-counter-clockwise-bold]",
  "test-tube": "icon-[ph--test-tube-bold]",
};

export type BagLifecycleAction =
  | "open"
  | "seal"
  | "empty"
  | "freeze"
  | "freeze-doses"
  | "thaw"
  | "thaw-doses"
  | "thaw-open"
  | "thaw-seal"
  | "thaw-empty";

export interface BagMenuItem {
  action: BagLifecycleAction;
  label: string;
  icon: BagMenuIcon;
}

const FINISH: BagMenuItem = { action: "empty", label: "Mark empty", icon: "check-circle" };
const SEAL: BagMenuItem = { action: "seal", label: "Mark sealed", icon: "package" };

export function bagMenuItems(state: BagState, frozenDoses: boolean): BagMenuItem[] {
  if (state === "frozen") {
    return [
      { action: "thaw-open", label: "Thaw & open", icon: "scissors" },
      { action: "thaw-seal", label: "Thaw", icon: "box-arrow-up" },
      { action: "thaw-empty", label: "Thaw & finish", icon: "check-circle" },
    ];
  }
  if (state === "sealed") {
    return [
      { action: "open", label: "Open", icon: "scissors" },
      { action: "freeze", label: "Freeze", icon: "snowflake" },
      FINISH,
    ];
  }
  if (state === "empty") {
    return [{ action: "open", label: "Reopen", icon: "arrow-counter-clockwise" }, SEAL];
  }
  if (frozenDoses) {
    return [{ action: "thaw-doses", label: "Thaw doses", icon: "box-arrow-up" }, FINISH];
  }
  return [
    SEAL,
    { action: "freeze", label: "Freeze bag", icon: "snowflake" },
    { action: "freeze-doses", label: "Freeze doses", icon: "test-tube" },
    FINISH,
  ];
}
