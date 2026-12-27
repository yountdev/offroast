import { FAMILIES, ORCHARD } from "../../shared/enums";

const orchard = (name: string) =>
  ORCHARD.map(
    ([family, parts]) => `WHEN ${parts.map((part) => `${name} LIKE '%${part}%'`).join(" OR ")} THEN '${family}'`,
  ).join(" ");

/** `readFamily` in SQL, for a column or expression and the note's name. */
export const familySql = (value: string, name: string) =>
  `CASE WHEN ${value} = 'blue' THEN 'green' WHEN ${value} = 'orange' THEN CASE ${orchard(name)} END WHEN ${value} IN (${FAMILIES.map((f) => `'${f}'`).join(", ")}) THEN ${value} END`;
