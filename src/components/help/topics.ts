export interface HelpTopic {
  slug: string;
  title: string;
  summary: string;
}

export const HELP_GROUPS: { label: string; topics: HelpTopic[] }[] = [
  {
    label: "Basics",
    topics: [
      { slug: "bags", title: "Bags and states", summary: "Sealed, Open, Frozen and Empty, and how days rested are counted." },
      { slug: "adding-bags", title: "Adding a bag", summary: "Which fields matter, and what the roast level and rest days do." },
    ],
  },
  {
    label: "Day to day",
    topics: [
      { slug: "queue", title: "Queue", summary: "Up next, the weeks of coffee left, and how bags are sorted." },
      { slug: "rest-windows", title: "Rest windows", summary: "Rough estimates of Ready and Peak, and where they come from." },
      { slug: "freezing", title: "Freezing", summary: "Freezing a bag or single doses, and what Thaw does." },
      { slug: "board-history", title: "Board and History", summary: "Moving bags between states, and finding finished ones." },
    ],
  },
  {
    label: "Numbers",
    topics: [
      { slug: "stats", title: "Stats", summary: "What each chart counts, and what it leaves out." },
      { slug: "prices", title: "Prices and orders", summary: "How an order’s total is split into a cost per bag." },
      { slug: "rewind", title: "Rewind", summary: "Your year in coffee, and which year a bag counts in." },
    ],
  },
  {
    label: "Settings",
    topics: [{ slug: "settings", title: "Settings", summary: "What each switch turns on or off, and where it shows." }],
  },
];

export const HELP_TOPICS = HELP_GROUPS.flatMap((g) => g.topics);

export const helpTopic = (slug: string | undefined) => HELP_TOPICS.find((t) => t.slug === slug) ?? null;
