import { memo } from 'react';
import { UNIT_DEFINITIONS } from '../../config/demand';
import type { RegionalSupplier } from '../../types/domain';
import { SUPPLY_ITEMS } from '../../types/domain';
import { SupplierCard } from './SupplierCard';

export const SuppliersTab = memo(function SuppliersTab({
  suppliers,
}: {
  suppliers: RegionalSupplier[];
}) {
  return (
    <section className="space-y-2">
      {suppliers.map((sup) => (
        <SupplierCard key={sup.id} sup={sup} />
      ))}
      <div className="rounded bg-surface border border-outline p-grid-2 space-y-1">
        <div className="font-label text-section-label uppercase text-on-surface-muted">
          Unit Definitions & Assumptions
        </div>
        {SUPPLY_ITEMS.map((item) => (
          <div key={item} className="text-[11px] text-on-surface-muted">
            <span className="text-on-surface font-medium">{item}:</span>{' '}
            {UNIT_DEFINITIONS[item].label} ({UNIT_DEFINITIONS[item].detail})
          </div>
        ))}
        <div className="text-[10px] font-mono text-on-surface-muted pt-1 border-t border-outline">
          Trucks, stock, and per-person unit rates are simulated planning assumptions.
        </div>
      </div>
    </section>
  );
});
