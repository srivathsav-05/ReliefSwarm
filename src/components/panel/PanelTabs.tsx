import type { KeyboardEvent } from 'react';
import { nextTabForKey, type PanelTab } from './types';

interface PanelTabsProps {
  activeTab: PanelTab;
  ordersCount: number;
  suppliersCount: number;
  onTabChange: (tab: PanelTab) => void;
}

export function PanelTabs({
  activeTab,
  ordersCount,
  suppliersCount,
  onTabChange,
}: PanelTabsProps) {
  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = nextTabForKey(activeTab, e.key);
    if (!next) return;
    e.preventDefault();
    onTabChange(next);
    document.getElementById(`panel-tab-${next}`)?.focus();
  };

  const items: Array<{ id: PanelTab; label: string }> = [
    { id: 'overview', label: 'Operations' },
    { id: 'orders', label: `Orders (${ordersCount})` },
    { id: 'suppliers', label: `Regional Suppliers (${suppliersCount})` },
    { id: 'benchmark', label: 'Benchmark' },
    { id: 'data', label: 'Data' },
  ];

  return (
    <div
      role="tablist"
      aria-label="Operations views"
      className="flex border-b border-outline bg-surface shrink-0 px-grid-1 gap-grid-1"
    >
      {items.map((item) => (
        <button
          key={item.id}
          id={`panel-tab-${item.id}`}
          type="button"
          role="tab"
          aria-selected={activeTab === item.id}
          aria-controls="panel-tabpanel"
          tabIndex={activeTab === item.id ? 0 : -1}
          onKeyDown={handleTabKeyDown}
          onClick={() => onTabChange(item.id)}
          className={`px-2 py-2 font-label text-label-md border-b-2 transition-colors duration-state-change ${
            activeTab === item.id
              ? 'border-primary text-primary'
              : 'border-transparent text-on-surface-muted hover:text-on-surface'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
