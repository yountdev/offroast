import type { SignupMode } from "../../lib/auth/users";

export type FaqSegment = string | { text: string; href: string };

export interface LandingFaqItem {
  question: string;
  segments: readonly FaqSegment[];
  answerText: string;
}

const makeItem = (question: string, segments: readonly FaqSegment[]): LandingFaqItem => ({
  question,
  segments,
  answerText: segments.map((part) => (typeof part === "string" ? part : part.text)).join(""),
});

const FIRST_ANSWER_BY_MODE: Record<SignupMode, readonly FaqSegment[]> = {
  open: [
    "Yes. ",
    { text: "Create an account", href: "/signup" },
    " to keep your bags for good. You can also ",
    { text: "add them in the demo", href: "/demo#/add" },
    " first and bring them along when you sign up.",
  ],
  invite: [
    "You can ",
    { text: "add your own bags in the demo", href: "/demo#/add" },
    ". Changes stay in this browser, and you can reset the demo anytime. To keep them for good, ",
    { text: "create an account", href: "/signup" },
    " with an invite.",
  ],
  closed: [
    "You can ",
    { text: "add your own bags in the demo", href: "/demo#/add" },
    ". Changes stay in this browser, and you can reset the demo anytime. Sign-ups are closed for now.",
  ],
};

const STATIC_FAQ_ITEMS: readonly LandingFaqItem[] = [
  makeItem("Do I need to log every brew?", [
    "No. Add a bag with its roast date, then mark it open, frozen or empty as you go.",
  ]),
  makeItem("How do you count days rested?", [
    "Roast day is day zero. Time in the freezer doesn’t count. If you freeze a bag on day 14 and thaw it a month later, it still has 14 days rested.",
  ]),
  makeItem("How does Off Roast pick the next bag?", [
    "By default, Off Roast picks the sealed or frozen bag with the most days rested. Turn on rest windows and it also considers which coffees are at or past their peak.",
  ]),
  makeItem("Can I set rest times by roaster?", [
    "Yes. Turn on rest windows in Settings, then set a minimum rest time for each roaster. You can override it for any bag.",
  ]),
];

/** Returns the 5 landing FAQ items with mode-matched copy for both the visible accordion and FAQPage JSON-LD. */
export function landingFaqItems(mode: SignupMode): LandingFaqItem[] {
  return [makeItem("Can I track my own coffee?", FIRST_ANSWER_BY_MODE[mode]), ...STATIC_FAQ_ITEMS];
}
