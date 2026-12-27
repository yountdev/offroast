export interface HelpTopic {
  slug: string;
  title: string;
  summary: string;
}

export const HELP_GROUPS: { label: string; topics: HelpTopic[] }[] = [
  {
    label: "Bags and rest",
    topics: [
      {
        slug: "bags",
        title: "Bags and dates",
        summary: "Why a bag’s dates change when you open, freeze or finish it, and how days rested are counted.",
      },
      {
        slug: "rest-windows",
        title: "Rest windows",
        summary: "Where Ready and Peak come from, and what moves them: roast level, Agtron, roaster and decaf.",
      },
      { slug: "freezing", title: "Freezing", summary: "Freezing a whole bag versus doses, and what each Thaw does." },
      { slug: "queue", title: "Queue", summary: "How Up next picks a bag, and where the weeks of coffee come from." },
    ],
  },
  {
    label: "Prices, stats and terms",
    topics: [
      { slug: "prices", title: "Prices and orders", summary: "How an order’s total becomes a cost per bag." },
      {
        slug: "stats",
        title: "Stats",
        summary: "What the opening and spending numbers count, and what the charts leave out.",
      },
      { slug: "rewind", title: "Rewind", summary: "Which year a bag counts in, and what the recap numbers assume." },
      { slug: "glossary", title: "Glossary", summary: "Days rested, rest window and doses in a sentence each." },
    ],
  },
  {
    label: "Your account",
    topics: [
      {
        slug: "account",
        title: "Account",
        summary: "Signing in, changing your email, and getting back a deleted bag or account.",
      },
    ],
  },
];

/** The questions people ask most, shown under the search box: [topic slug, section id]. */
export const HELP_POPULAR: [string, string][] = [
  ["bags", "how-are-days-rested-counted"],
  ["rest-windows", "how-is-a-rest-window-worked-out"],
  ["queue", "how-does-up-next-pick-a-bag"],
  ["freezing", "what-do-the-thaw-options-do"],
  ["prices", "how-is-a-bag-s-cost-worked-out"],
  ["stats", "what-do-the-charts-leave-out"],
];

export const HELP_TOPICS = HELP_GROUPS.flatMap((g) => g.topics);

export const helpTopic = (slug: string | undefined) => HELP_TOPICS.find((t) => t.slug === slug) ?? null;
