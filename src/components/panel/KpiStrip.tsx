import { memo } from 'react';
import { Package, ShieldCheck, Truck as TruckIcon } from 'lucide-react';

interface KpiStripProps {
  activeTrucks: number;
  totalTrucks: number;
  deliveredOrders: number;
  totalOrders: number;
  autonomyText: string;
}

export const KpiStrip = memo(function KpiStrip({
  activeTrucks,
  totalTrucks,
  deliveredOrders,
  totalOrders,
  autonomyText,
}: KpiStripProps) {
  return (
    <div
      role="group"
      aria-label="Fleet and delivery summary"
      className="grid grid-cols-3 gap-px bg-outline border-b border-outline shrink-0"
    >
      <div className="bg-surface-panel px-grid-2 py-grid-1">
        <div className="font-label text-section-label uppercase text-on-surface-muted flex items-center gap-1">
          <TruckIcon className="w-3 h-3 text-primary" />
          <span>Fleet</span>
        </div>
        <div className="font-mono text-mono-md text-on-surface mt-0.5">
          {activeTrucks}/{totalTrucks} active
        </div>
      </div>
      <div className="bg-surface-panel px-grid-2 py-grid-1">
        <div className="font-label text-section-label uppercase text-on-surface-muted flex items-center gap-1">
          <Package className="w-3 h-3 text-success" />
          <span>Orders</span>
        </div>
        <div className="font-mono text-mono-md text-on-surface mt-0.5">
          {deliveredOrders}/{totalOrders} done
        </div>
      </div>
      <div className="bg-surface-panel px-grid-2 py-grid-1">
        <div className="font-label text-section-label uppercase text-on-surface-muted flex items-center gap-1">
          <ShieldCheck className="w-3 h-3 text-agent-dispatcher" />
          <span>Autonomy</span>
        </div>
        <div className="font-mono text-mono-md text-on-surface mt-0.5">{autonomyText}</div>
      </div>
    </div>
  );
});
