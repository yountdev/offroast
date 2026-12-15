export interface HelpTopic {
  slug: string;
  title: string;
  summary: string;
}

export const HELP_GROUPS: { label: string; topics: HelpTopic[] }[] = [
  {
    label: "Bags and rest",
    topics: [
      { slug: "bags", title: "Bags and dates", summary: "Which dates a state change sets or clears, and how days rested are counted." },
      { slug: "queue", title: "Queue", summary: "How Up next picks a bag, where the weeks of coffee come from, and the sort order." },
      { slug: "rest-windows", title: "Rest windows", summary: "Where Ready and Peak come from, and how roaster, bag and decaf change them." },
      { slug: "freezing", title: "Freezing", summary: "Freezing a whole bag versus single doses, and what each Thaw does." },
      { slug: "board-history", title: "Board and History", summary: "What dragging a card changes, and what the card and table numbers mean." },
    ],
  },
  {
    label: "Numbers",
    topics: [
      { slug: "stats", title: "Stats", summary: "What the opening and spending numbers count, and what the charts leave out." },
      { slug: "prices", title: "Prices and orders", summary: "How an order’s total is split into a cost per bag." },
      { slug: "rewind", title: "Rewind", summary: "Which year a bag counts in, and what the recap numbers assume." },
    ],
  },
];

export const HELP_TOPICS = HELP_GROUPS.flatMap((g) => g.topics);

export const helpTopic = (slug: string | undefined) => HELP_TOPICS.find((t) => t.slug === slug) ?? null;
