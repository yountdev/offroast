import { ON_HAND_BAG_STATES } from "../../shared/rest";

const ON_HAND_STATES_SQL = ON_HAND_BAG_STATES.map((state) => `'${state}'`).join(", ");

/** SQL predicate matching on-hand bag states so SQLite can seek `bags_user_state (user_id, state)`. */
export const onHandStateSql = (column = "state") => `${column} IN (${ON_HAND_STATES_SQL})`;
