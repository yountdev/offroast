import { restDays, type RestInput } from "../../shared/rest";

const asOf = "2026-11-22";
const roastDate = "2026-11-01";

export const coffees = [
  { name: "Nyeri", origin: "Kenya", process: "Washed", state: "open", grams: 150, roast_date: roastDate, freezes: [] },
  {
    name: "Guji", origin: "Ethiopia", process: "Natural", state: "sealed", grams: 250,
    roast_date: roastDate, freezes: [{ started_on: "2026-11-08", ended_on: "2026-11-15" }],
  },
  {
    name: "Huila", origin: "Colombia", process: "Washed", state: "frozen", grams: 200,
    roast_date: "2026-11-05", freezes: [{ started_on: "2026-11-14", ended_on: null }],
  },
] as const;

export const daysRested = (bag: RestInput) => restDays(bag, asOf).days_rested!;
export const gujiOnShelf = daysRested({ ...coffees[1], freezes: [] });
