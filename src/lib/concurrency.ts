/** Runs `worker` over `items` with at most `limit` invocations in flight at once. */
export async function runWithConcurrency<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (!items.length) return;
  const cap = Math.max(1, Math.min(Math.floor(limit) || 1, items.length));
  let index = 0;
  await Promise.all(
    Array.from({ length: cap }, async () => {
      while (index < items.length) {
        const current = items[index++];
        await worker(current);
      }
    }),
  );
}
