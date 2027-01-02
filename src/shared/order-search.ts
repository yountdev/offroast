export function matchesOrderQuery(
  order: { label: string; ordered_on: string; seller?: string | null },
  summary: string,
  lowerQuery: string,
): boolean {
  return `${order.label} ${summary} ${order.ordered_on} ${order.seller ?? ""}`.toLowerCase().includes(lowerQuery);
}
