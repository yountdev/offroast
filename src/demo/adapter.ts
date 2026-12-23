import type { Database, SqlValue } from "sql.js";

/** Gives a sql.js database the parts of D1 the app uses. */
export function adapter(sql: Database): D1Database {
  function prepare(query: string, args: SqlValue[] = []) {
    function execute() {
      const stmt = sql.prepare(query, args);
      const results = [];
      try {
        while (stmt.step()) results.push(stmt.getAsObject());
      } finally {
        stmt.free();
      }
      const changes = sql.getRowsModified();
      const last_row_id = sql.exec("SELECT last_insert_rowid()")[0].values[0][0];
      return { results, success: true, meta: { changes, last_row_id } };
    }
    return {
      bind: (...values: SqlValue[]) => prepare(query, values),
      execute,
      run: async () => execute(),
      all: async () => execute(),
      first: async (column?: string) => {
        const row = execute().results[0];
        return row ? (column ? row[column] : row) : null;
      },
    };
  }
  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      sql.run("SAVEPOINT batch");
      try {
        return statements.map((s) => s.execute());
      } catch (error) {
        sql.run("ROLLBACK TO batch");
        throw error;
      } finally {
        sql.run("RELEASE batch");
      }
    },
  } as unknown as D1Database;
}
