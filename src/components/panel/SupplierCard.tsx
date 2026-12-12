import type { RegionalSupplier } from '../../types/domain';
import { SUPPLY_ITEMS } from '../../types/domain';

export function SupplierCard({ sup }: { sup: RegionalSupplier }) {
  return (
    <div className="rounded bg-surface border border-outline p-grid-1 space-y-1.5">
      <div className="space-y-0.5">
        <div title={sup.name} className="font-title text-title-sm text-on-surface break-words">
          {sup.name}
        </div>
        <div>
          <span className="inline-block font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated border border-outline text-on-surface-muted">
            Simulated
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {SUPPLY_ITEMS.map((item) => {
          const avail = sup.stock[item];
          const init = sup.initialStock[item];
          const pct = init > 0 ? Math.round((avail / init) * 100) : 0;
          return (
            <div key={item} className="rounded-sm bg-surface-panel border border-outline px-2 py-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-on-surface-muted">{item}</span>
                <span className="font-mono text-on-surface">
                  {avail}/{init}
                </span>
              </div>
              <div className="mt-1 h-1 rounded-full bg-surface overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-state-change"
                  style={{ width: `${pct}%` }}
                />
              </div>
              {sup.reserved[item] > 0 && (
                <div className="mt-0.5 font-mono text-[10px] text-primary">
                  Reserved: {sup.reserved[item]}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
