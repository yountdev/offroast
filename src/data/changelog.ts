export interface ChangelogHighlight {
  lead: string;
  body: string;
  href?: string;
  linkLabel?: string;
}

/** Links that open without an account. Everything else leads signed-out visitors to sign-in. */
export const opensSignedOut = (href: string) => /^\/(?:help|demo|signup|changelog|privacy|terms)(?:[/#?]|$)/.test(href);

export interface ChangelogEntry {
  /** Stable identifier (YYYY-MM-DD or YYYY-MM-DD-slug), newest first. */
  id: string;
  /** ISO date (YYYY-MM-DD). */
  date: string;
  /** Plain-English summary of the release. */
  title: string;
  /** 1 to 3 key user-facing changes. */
  highlights: ChangelogHighlight[];
  /** Optional short list of smaller noticeable improvements. */
  improvements?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    id: "2027-01-01",
    date: "2027-01-01",
    title: "Edit tasting notes on a bag's page",
    highlights: [
      {
        lead: "Update tasting notes in place",
        body: "Add, remove, and reorder tasting notes directly in the Coffee panel without opening the full edit form.",
      },
    ],
  },
  {
    id: "2026-12-29",
    date: "2026-12-29",
    title: "A tidier Settings, currencies and bag photos",
    highlights: [
      {
        lead: "Find settings faster",
        body: "Bags, App preferences and Data now have their own pages. On your phone, Settings opens as a list.",
        href: "/settings/bags",
        linkLabel: "Open Settings",
      },
      {
        lead: "No time zone to set",
        body: "Off Roast now uses your device's time zone, so days of rest stay right when you travel.",
      },
      {
        lead: "Choose your currency",
        body: "If you track prices, pick your local currency in Settings so orders, bag costs, Stats and Rewind match what you pay.",
        href: "/settings/prices",
        linkLabel: "Open Prices",
      },
    ],
    improvements: [
      "Attach a photo while adding a bag, or retry and upload one on the bag's page if a product link fails to load.",
      "Restore from a JSON backup in Settings, Data. Bag photos aren’t part of the file.",
    ],
  },
  {
    id: "2026-12-28",
    date: "2026-12-28",
    title: "Spending by year and quicker undo",
    highlights: [
      {
        lead: "Switch years in Spending",
        body: "If you track prices, pick a year in Stats to see what you spent. Select a seller to see their orders.",
        href: "/stats#spending",
        linkLabel: "Open Stats",
      },
      { lead: "Undo a deletion", body: "If you delete a bag by mistake, select Undo to bring it back." },
      { lead: "Search from any Help topic", body: "On your phone, use the topic menu to jump to another guide." },
    ],
    improvements: [
      "Select a bag photo to see it full size.",
      "The weight buttons on a bag now include the sizes you buy most.",
      "Off Roast shows an offline screen with a retry link when your connection drops, and the demo keeps working offline after your first visit.",
    ],
  },
  {
    id: "2026-12-27",
    date: "2026-12-27",
    title: "Off Roast is open to everyone",
    highlights: [
      {
        lead: "Create an account",
        body: "Sign up with your email address. You can keep the bags you added in the demo now or import them later from Data settings.",
        href: "/signup",
        linkLabel: "Sign up",
      },
      {
        lead: "History shows 50 bags per page",
        body: "Search and filters still cover your whole collection.",
        href: "/all",
        linkLabel: "Open History",
      },
      {
        lead: "Open matching bags from Stats",
        body: "Select a chart row, slice or tasting note to see those bags in History.",
        href: "/stats",
        linkLabel: "Open Stats",
      },
    ],
    improvements: [
      "If you track prices, you can add and filter orders, and attach or unlink bags from an order.",
      "Settings and orders ask before you lose unsaved changes.",
    ],
  },
  {
    id: "2026-12-26",
    date: "2026-12-26",
    title: "A steadier Rewind",
    highlights: [
      {
        lead: "Rewind is easier to read",
        body: "Cards keep the same width from one to the next, highlights are easier to scan, and the last card sums up your year as a receipt.",
        href: "/rewind",
        linkLabel: "Open Rewind",
      },
      {
        lead: "Turn off keyboard shortcuts",
        body: "If single keys like n and / get in your way, you can switch them off in Settings. Arrow keys still move through Rewind.",
        href: "/settings/app#keyboard",
        linkLabel: "Keyboard settings",
      },
    ],
    improvements: [
      "Off Roast is easier to use with a keyboard or screen reader. Focus stays where you expect after you edit or remove something, and updates are read aloud.",
    ],
  },
  {
    id: "2026-12-25",
    date: "2026-12-25",
    title: "Notes on bags",
    highlights: [
      {
        lead: "Write notes on a bag",
        body: "Keep recipes, brews and anything else you want to remember on the bag’s page. Notes are dated and searchable, and can include lists, links and bold text.",
        href: "/help/bags",
        linkLabel: "How notes work",
      },
      {
        lead: "Pick from common origins, processes and varieties",
        body: "They appear below your own when you add or edit a bag, and you can still type anything else.",
        href: "/add",
        linkLabel: "Add a bag",
      },
      {
        lead: "New tasting notes get their color automatically",
        body: "Add a common note like Blueberry and it goes straight into a flavor family. There are now ten, including Stone fruit, Tropical fruit, Green fruit and Sugar.",
        href: "/settings/notes",
        linkLabel: "Tasting notes",
      },
    ],
    improvements: ["The note box shows bold and italic as you type."],
  },
  {
    id: "2026-12-24",
    date: "2026-12-24",
    title: "A new place for backups",
    highlights: [
      {
        lead: "Backups moved to Backblaze",
        body: "The monthly encrypted backup is now saved to Backblaze, a storage company, instead of GitHub. The privacy page also says more about how your data is used.",
        href: "/privacy#who-else-handles-it",
        linkLabel: "Who handles your data",
      },
    ],
  },
  {
    id: "2026-12-23",
    date: "2026-12-23",
    title: "Backups are kept for less time",
    highlights: [
      {
        lead: "Shorter backups",
        body: "Backups are now kept for 90 days at most, instead of about 13 months.",
        href: "/privacy#deleting-bags-and-accounts",
        linkLabel: "How deleting works",
      },
    ],
  },
  {
    id: "2026-12-22",
    date: "2026-12-22",
    title: "More control of your account",
    highlights: [
      {
        lead: "Manage your account",
        body: "Change your email, set your time zone, see where you’re signed in, or delete your account.",
        href: "/settings/account",
        linkLabel: "Account settings",
      },
      {
        lead: "Restore deleted bags",
        body: "Bags you delete can be brought back for 30 days.",
        href: "/settings/data#deleted",
        linkLabel: "Recently deleted",
      },
    ],
    improvements: [
      "Large photos are made smaller before they upload.",
      "Location and camera details are removed from photos you add.",
      "Tasting notes stay in the order you enter them, and you can rearrange them.",
    ],
  },
  {
    id: "2026-12-21-fields",
    date: "2026-12-21",
    title: "Named subscriptions",
    highlights: [
      {
        lead: "Name and end subscriptions",
        body: "Tell similar subscriptions apart, and end the ones you no longer get.",
        href: "/settings/prices",
        linkLabel: "Open Prices",
      },
    ],
    improvements: [
      "The Board now shows only the bags you still have. Finished bags are in History.",
      "Removing a passkey now signs out your other devices.",
    ],
  },
  {
    id: "2026-12-20-demo",
    date: "2026-12-20",
    title: "Performance improvements",
    highlights: [
      {
        lead: "Faster app and demo",
        body: "Pages load faster across the signed-in app and demo, with demo screens loaded on demand.",
      },
    ],
    improvements: [
      "Roaster names in the bag list are easier to tap.",
      "The bag page is tidier on phones, with an easier-to-read history.",
      "Editing a bag now looks and works like adding one.",
      "The bag form shows which sections still need something before you can save.",
    ],
  },
  {
    id: "2026-12-19-names-and-sections",
    date: "2026-12-19",
    title: "Searchable Help, optional coffee names, and a sectioned Add bag form",
    highlights: [
      {
        lead: "Overhauled Help",
        body: "Help is now searchable, has a sidebar for jumping between sections, and shows live examples from your own bags. It’s also public, so you can share links without signing in.",
        href: "/help",
        linkLabel: "Open Help",
      },
      {
        lead: "Coffee names are optional",
        body: "If you turn off Coffee name in Settings, bags are titled from their origin, process and variety instead. Lists, Up next, Rewind and reminders follow suit, and a bag needs just one identifying detail to save.",
        href: "/settings/bags#display",
        linkLabel: "Open Settings",
      },
      {
        lead: "Add bag, in sections",
        body: "The form now has Bag, Origin, Coffee, Roast and Order sections, with a sticky jump rail, filled-field counts and error markers. Nothing sits behind More details anymore.",
        href: "/add",
        linkLabel: "Add a bag",
      },
    ],
    improvements: [
      "Up next is now a compact band across the Queue tabs, with a one-tap Open or Thaw action.",
      "The public home page has live rest-window and supply calculators.",
      "The Add bag action bar stays in view, so you can save from any section.",
      "A notification now appears when a new release ships, linking to the changelog.",
      "Standout bags in Stats now compare directly against your averages.",
      "Settings and Help now have Suggest a feature and Report an issue links.",
    ],
  },
  {
    id: "2026-12-18",
    date: "2026-12-18",
    title: "Faster navigation, roast-date presets, and quieter Rewind",
    highlights: [
      {
        lead: "Instant page switching",
        body: "Moving between Queue, Stats, History, Settings, and Help is faster, with cached responses and no layout jump when switching filter tabs.",
      },
      {
        lead: "Recent roast-date preset",
        body: "Adding a bag now offers a one-tap preset for your most recently entered roast date, speeding up multi-bag orders.",
      },
    ],
    improvements: ["Yearly Rewind stays hidden until your oldest roasted bag is over a month old."],
  },
  {
    id: "2026-12-15",
    date: "2026-12-15",
    title: "Optional price tracking, donut charts, and unified Stats",
    highlights: [
      {
        lead: "Optional price tracking",
        body: "Track what each bag cost through orders and subscriptions. Off by default and kept entirely optional in Settings.",
        href: "/settings/prices",
        linkLabel: "Price settings",
      },
      {
        lead: "Donut charts in Stats",
        body: "Bags on hand, Roast level, Origins, and Processes now open as donut charts with a toggle to switch any card back to bars. Roasters moved into Stats.",
        href: "/stats",
        linkLabel: "View Stats",
      },
      {
        lead: "Faster bag entry",
        body: "Create bags already frozen, start with the roast date first, and keep optional fields tucked out of the way.",
      },
    ],
    improvements: [
      "Added an optional Agtron roast-number toggle, off by default.",
      "Rest windows now default to off for new accounts, with softer readiness wording.",
      "Swapped Board for Stats in the phone tab bar and moved Settings into the main bar.",
    ],
  },
  {
    id: "2026-12-13",
    date: "2026-12-13",
    title: "Rest windows, single-dose freezing, and a browser demo",
    highlights: [
      {
        lead: "Rest windows by roast level and roaster",
        body: "Set recommended rest windows per roast level or per roaster, and see when each bag is opening up or ready.",
        href: "/settings/rest",
        linkLabel: "Rest settings",
      },
      {
        lead: "Single-dose freezing and drag-and-drop Board",
        body: "Freeze individual doses out of an open bag, and drag bag cards directly between Sealed, Open, Frozen, and Empty columns.",
      },
      {
        lead: "Browser-only demo mode",
        body: "Try Off Roast with sample bags directly in your browser without creating an account.",
        href: "/demo",
        linkLabel: "Try the demo",
      },
    ],
    improvements: [
      "Split Settings into dedicated pages with collapsible list editors and undo for merged items.",
      "Export now lets you pick specific sections, bag states, and roast-date ranges.",
      "Track producer, farm, region, and open/empty dates on every bag.",
    ],
  },
  {
    id: "2026-12-11",
    date: "2026-12-11",
    title: "Initial release",
    highlights: [
      {
        lead: "Bag ledger and rest-day math",
        body: "Track Sealed, Open, Frozen, and Empty bags across Queue, Board, and History, with automatic days-rested counts that pause while a bag is frozen.",
      },
      {
        lead: "Stats and Yearly Rewind",
        body: "See your runway, grams on hand, flavor-family spectrum, and a year-in-review recap of your coffee habits.",
      },
      {
        lead: "Passkey sign-in and bag photos",
        body: "Sign in with a passkey or an email link backup, and attach multiple photos to any bag.",
      },
    ],
  },
];

export const LATEST_CHANGELOG_ENTRY: ChangelogEntry | undefined = CHANGELOG[0];
