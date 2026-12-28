export const EXPORTS_FOLDER = "~/offroast-exports";

/** Goes to stderr, so it stays out of the SQL. */
export function remindToDelete(file) {
  console.error(
    `Reminder: ${file} and the SQL made from it hold members' data. Keep both in ${EXPORTS_FOLDER} and delete them before you finish.`,
  );
}
