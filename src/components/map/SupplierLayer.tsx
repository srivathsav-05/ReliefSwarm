import L from 'leaflet';
import { memo, useMemo } from 'react';
import { Marker, Popup } from 'react-leaflet';
import { SUPPLY_ITEMS, type RegionalSupplier } from '../../types/domain';

function createSupplierIcon(): L.DivIcon {
  return L.divIcon({
    className: 'supplier-div-icon',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div style="width:22px;height:22px;border-radius:4px;background:#083344;border:2px solid #22D3EE;display:flex;align-items:center;justify-content:center;color:#67E8F9;font:700 10px monospace;">S</div>`,
  });
}

interface SupplierLayerProps {
  suppliers: RegionalSupplier[];
}

export const SupplierLayer = memo(function SupplierLayer({ suppliers }: SupplierLayerProps) {
  const supplierIcon = useMemo(() => createSupplierIcon(), []);
  return (
    <>
      {suppliers.map((sup) => (
        <Marker key={sup.id} position={[sup.lat, sup.lng]} icon={supplierIcon}>
          <Popup>
            <div className="min-w-[210px] space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-on-surface">{sup.name}</span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated text-on-surface-muted border border-outline">
                  Simulated
                </span>
              </div>
              <div className="text-[11px] text-primary font-medium">Regional Supplier</div>
              <div className="border-t border-outline pt-1 space-y-1">
                {SUPPLY_ITEMS.map((item) => (
                  <div
                    key={item}
                    className="flex items-center justify-between font-mono text-[11px]"
                  >
                    <span className="text-on-surface-muted">{item}</span>
                    <span className="text-on-surface">
                      {sup.stock[item]} avail ({sup.reserved[item]} reserved)
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </Popup>
        </Marker>
      ))}
    </>
  );
});
