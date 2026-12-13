import { pickerLists } from "../components/bags/types";
import { getBag, type Bag } from "../lib/db/bags";
import { DbError } from "../lib/db/errors";
import { listOptions } from "../lib/db/options";
import { getRestConfig } from "../lib/db/rest";
import { bagImageSrc } from "../lib/ui";

export async function loadDetail(db: D1Database, today: string, idParam: string, image: (bag: Bag) => string | null = bagImageSrc) {
  const id = Number(idParam);
  let bag: Bag | null = null;
  if (Number.isInteger(id) && id > 0) {
    try {
      bag = await getBag(db, id, today);
    } catch (err) {
      if (!(err instanceof DbError && err.code === "NOT_FOUND")) throw err;
    }
  }

  const [lists, restConfig] = bag ? await Promise.all([listOptions(db).then(pickerLists), getRestConfig(db)]) : [null, null];

  const imgSrc = bag ? image(bag) : null;
  return { bag, lists, restConfig, today, imgSrc };
}
