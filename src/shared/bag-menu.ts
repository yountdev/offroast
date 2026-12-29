import type { BagState } from "./rest";

export type BagMenuIcon =
  "check-circle" | "package" | "scissors" | "box-arrow-up" | "snowflake" | "arrow-counter-clockwise" | "test-tube";

export type BagLifecycleAction = "open" | "seal" | "empty" | "freeze" | "freeze-doses" | "thaw" | "thaw-doses";

export interface BagMenuItem {
  action: BagLifecycleAction;
  label: string;
  icon: BagMenuIcon;
}

const FINISH: BagMenuItem = { action: "empty", label: "Mark empty", icon: "check-circle" };
const SEAL: BagMenuItem = { action: "seal", label: "Mark sealed", icon: "package" };

export function bagMenuItems(state: BagState, frozenDoses: boolean): BagMenuItem[] {
  if (state === "frozen") {
    return [{ action: "thaw", label: "Thaw", icon: "box-arrow-up" }];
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
