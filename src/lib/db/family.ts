import { FAMILIES } from "../../shared/enums";

/** `readFamily` in SQL, for a column or expression. */
export const familySql = (value: string) => `CASE WHEN ${value} = 'blue' THEN 'green' WHEN ${value} IN (${FAMILIES.map((f) => `'${f}'`).join(", ")}) THEN ${value} END`;
