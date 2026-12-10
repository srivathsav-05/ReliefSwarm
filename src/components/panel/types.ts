import type { MetricStats } from '../../engine/benchmark';

export type PanelTab = 'overview' | 'orders' | 'suppliers' | 'benchmark' | 'data';

export const TAB_ORDER: PanelTab[] = ['overview', 'orders', 'suppliers', 'benchmark', 'data'];

/** Moves between Operations panel tabs using the WAI-ARIA tabs keyboard pattern. */
export function nextTabForKey(current: PanelTab, key: string): PanelTab | null {
  const idx = TAB_ORDER.indexOf(current);
  if (key === 'ArrowRight') return TAB_ORDER[(idx + 1) % TAB_ORDER.length];
  if (key === 'ArrowLeft') return TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length];
  if (key === 'Home') return TAB_ORDER[0];
  if (key === 'End') return TAB_ORDER[TAB_ORDER.length - 1];
  return null;
}

export function formatStat(stat: MetricStats | null, unit = ''): string {
  if (!stat) return '--';
  return `${stat.mean}${unit} (${stat.min}-${stat.max})`;
}
