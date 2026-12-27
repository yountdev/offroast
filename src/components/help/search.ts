import MiniSearch from "minisearch";
import { helpSections } from "./sections";

export function createHelpIndex() {
  const search = new MiniSearch({
    fields: ["title", "text", "topic"],
    storeFields: ["slug", "id", "title", "topic", "text"],
    idField: "key",
    searchOptions: { boost: { title: 3, topic: 1.5 }, prefix: true, fuzzy: 0.2, combineWith: "AND" },
  });
  search.addAll(helpSections().map((s, i) => ({ ...s, key: i })));
  return search;
}
