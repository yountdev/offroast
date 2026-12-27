import type { BagLifecycleAction } from "../shared/bag-menu";
import type { BagState } from "../shared/rest";
import { actions } from "./client";
import { type ToastSpec, type ToastTone, type UndoSpec, undoState } from "./toast";
import { upperFirst } from "./ui";

const ACTION_VERB: Record<string, string> = {
  thaw: "thawed",
  "thaw-open": "thawed and opened",
  "thaw-seal": "thawed and marked sealed",
  "thaw-empty": "thawed and marked empty",
  freeze: "frozen",
  seal: "marked sealed",
  open: "opened",
  empty: "marked empty",
};

function stateToastTone(state?: string | null): ToastTone {
  if (state === "sealed") return "sealed";
  if (state === "open") return "open";
  if (state === "frozen") return "frozen";
  if (state === "empty") return "muted";
  return "default";
}

interface BagTransitionInput {
  id: number;
  action: BagLifecycleAction | string;
  today: string;
  prevState?: BagState;
  bagName?: string;
  doses?: boolean;
  opened_on?: string | null;
  emptied_on?: string | null;
}

export type BagTransitionResult =
  { error: { message: string }; toast?: undefined } | { error?: undefined; toast: ToastSpec };

export async function runBagTransition(input: BagTransitionInput): Promise<BagTransitionResult> {
  const { id, action, today, prevState, bagName, doses, opened_on, emptied_on } = input;
  const subject = bagName ? `${bagName} ` : "";

  if (action === "freeze-doses") {
    const res = await actions.bags.freeze({ id, today, mode: "doses" });
    if (res.error) return { error: res.error };
    return {
      toast: {
        message: upperFirst(`${subject}frozen as doses.`),
        tone: "frozen",
        undo: { type: "thaw", id },
      },
    };
  }

  if (action === "thaw-doses") {
    const res = await actions.bags.thaw({ id, today });
    if (res.error) return { error: res.error };
    return {
      toast: {
        message: upperFirst(`${subject}thawed.`),
        tone: "open",
        undo: { type: "freeze", id, doses: true },
      },
    };
  }

  if (action === "freeze") {
    const res = await actions.bags.freeze({ id, today });
    if (res.error) return { error: res.error };
    return {
      toast: {
        message: upperFirst(`${subject}frozen.`),
        tone: "frozen",
        undo: { type: "thaw", id },
      },
    };
  }

  if (action === "thaw") {
    const res = await actions.bags.thaw({ id, today });
    if (res.error) return { error: res.error };
    return {
      toast: {
        message: upperFirst(`${subject}thawed.`),
        tone: stateToastTone(res.data?.state),
        undo: { type: "freeze", id },
      },
    };
  }

  if (action === "thaw-open" || action === "thaw-seal" || action === "thaw-empty") {
    const target = action === "thaw-open" ? "open" : action === "thaw-seal" ? "sealed" : "empty";
    const thawed = await actions.bags.thaw({ id, today });
    if (thawed.error) return { error: thawed.error };
    let undo: UndoSpec = { type: "freeze", id };
    if (thawed.data?.state !== target) {
      undo = { type: "freeze", id, restore: thawed.data ? undoState(thawed.data) : undefined };
      const updated = await actions.bags.update({ id, state: target, today });
      if (updated.error) return { error: updated.error };
    }
    return {
      toast: {
        message: upperFirst(`${subject}${ACTION_VERB[action]}.`),
        tone: stateToastTone(target),
        undo,
      },
    };
  }

  const target = action === "open" ? "open" : action === "seal" ? "sealed" : "empty";
  const verb = action === "open" && prevState === "empty" ? "reopened" : (ACTION_VERB[action] ?? "marked empty");
  const updated = await actions.bags.update({ id, state: target, today });
  if (updated.error) return { error: updated.error };

  let undo: UndoSpec | undefined;
  if (prevState && prevState !== "frozen") {
    const prev = updated.data?.previous;
    undo = {
      type: "state",
      id,
      state: prevState,
      ...(prev
        ? { doses: prev.doses, opened_on: prev.opened_on, emptied_on: prev.emptied_on }
        : {
            ...(doses !== undefined && { doses }),
            ...(opened_on !== undefined && { opened_on }),
            ...(emptied_on !== undefined && { emptied_on }),
          }),
    };
  }

  return {
    toast: {
      message: upperFirst(`${subject}${verb}.`),
      tone: stateToastTone(target),
      undo,
    },
  };
}
