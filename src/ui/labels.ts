/** Formats an internal order ID (e.g. "ord_05", "trf_02") as a human-readable label (e.g. "Order #5", "Transfer #2"). */
export function formatOrderLabel(id: string): string {
  const trfMatch = id.match(/^trf_0*(\d+)$/i);
  if (trfMatch) return `Transfer #${trfMatch[1]}`;
  const ordMatch = id.match(/^ord_0*(\d+)$/i);
  if (ordMatch) return `Order #${ordMatch[1]}`;
  const numMatch = id.match(/(\d+)$/);
  if (numMatch) return `Order #${parseInt(numMatch[1], 10)}`;
  return id;
}
