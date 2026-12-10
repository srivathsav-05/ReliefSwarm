import { memo } from 'react';
import L from 'leaflet';
import { Marker, Polyline, Popup } from 'react-leaflet';
import { SUPPLY_ITEMS, type Truck } from '../../types/domain';

function createTruckIcon(truck: Truck): L.DivIcon {
  const bg =
    truck.status === 'holding'
      ? '#FB7185'
      : truck.status === 'en_route_site'
        ? '#22D3EE'
        : truck.status === 'en_route_supplier'
          ? '#F59E0B'
          : '#9CA3AF';
  const num = truck.name.replace(/\D+/g, '') || 'T';
  return L.divIcon({
    className: 'truck-div-icon',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<div style="width:26px;height:26px;border-radius:4px;background:#111827;border:2px solid ${bg};display:flex;align-items:center;justify-content:center;color:#F3F4F6;font:700 11px monospace;box-shadow:0 2px 6px rgba(0,0,0,0.6);">T${num}</div>`,
  });
}

interface TruckLayerProps {
  trucks: Truck[];
}

export const TruckLayer = memo(function TruckLayer({ trucks }: TruckLayerProps) {
  return (
    <>
      {trucks.map((truck) => {
        if (!truck.activeLeg || truck.activeLeg.geometry.length < 2) return null;
        const positions: [number, number][] = truck.activeLeg.geometry.map((pt) => [pt[1], pt[0]]);
        const isToSite = truck.activeLeg.kind === 'to_site';
        const color = truck.status === 'holding' ? '#FB7185' : isToSite ? '#22D3EE' : '#F59E0B';
        return (
          <Polyline
            key={`route_${truck.id}`}
            positions={positions}
            pathOptions={{
              color,
              weight: isToSite ? 3.5 : 2.5,
              opacity: 0.85,
              dashArray: isToSite ? undefined : '6 6',
            }}
          />
        );
      })}
      {trucks.map((truck) => (
        <Marker key={truck.id} position={[truck.lat, truck.lng]} icon={createTruckIcon(truck)}>
          <Popup>
            <div className="min-w-[200px] space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-on-surface">{truck.name}</span>
                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated text-on-surface-muted border border-outline">
                  Simulated
                </span>
              </div>
              <div className="text-[11px] text-on-surface-muted">
                Status: <span className="text-on-surface font-mono">{truck.status}</span>
              </div>
              {truck.activeLeg && (
                <div className="text-[11px] text-primary">
                  Leg: {truck.activeLeg.fromLabel} to {truck.activeLeg.toLabel} (
                  {truck.activeLeg.etaMinutes} min)
                </div>
              )}
              <div className="border-t border-outline pt-1 space-y-1">
                <div className="text-[11px] text-on-surface-muted">
                  Cargo (Cap {truck.capacity}):
                </div>
                {SUPPLY_ITEMS.map((item) => (
                  <div
                    key={item}
                    className="flex items-center justify-between font-mono text-[11px]"
                  >
                    <span className="text-on-surface-muted">{item}</span>
                    <span className="text-on-surface">{truck.cargo[item]}</span>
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
