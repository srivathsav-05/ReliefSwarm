import L from 'leaflet';
import { useMemo } from 'react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
} from 'react-leaflet';
import { VIJAYAWADA_CENTER } from '../data/vijayawada';
import type {
  RegionalSupplier,
  ReliefSite,
  SiteTier,
  Truck,
} from '../types/domain';
import { SUPPLY_ITEMS } from '../types/domain';

interface MapViewProps {
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  trucks: Truck[];
}

const TIER_COLORS: Record<SiteTier, string> = {
  Hospital: '#EF4444',
  Shelter: '#F59E0B',
  Village: '#22D3EE',
  Depot: '#9CA3AF',
};

function createTruckIcon(truck: Truck): L.DivIcon {
  const num = truck.name.replace('Truck ', 'T');
  const active = truck.status !== 'idle';
  const bg =
    truck.status === 'en_route_site'
      ? '#22D3EE'
      : truck.status === 'en_route_supplier'
        ? '#F59E0B'
        : truck.status === 'loading'
          ? '#10B981'
          : '#374151';
  const textColor = active ? '#0B0F17' : '#F3F4F6';

  return L.divIcon({
    className: 'truck-div-icon',
    iconSize: [28, 22],
    iconAnchor: [14, 11],
    html: `<div style="width:28px;height:22px;border-radius:4px;background:${bg};color:${textColor};border:1.5px solid #0B0F17;display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:600;box-shadow:0 2px 6px rgba(0,0,0,0.65);">${num}</div>`,
  });
}

function createSupplierIcon(): L.DivIcon {
  return L.divIcon({
    className: 'truck-div-icon',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div style="width:22px;height:22px;border-radius:4px;background:#0E3A46;color:#22D3EE;border:1.5px solid #22D3EE;display:flex;align-items:center;justify-content:center;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;box-shadow:0 2px 6px rgba(0,0,0,0.6);">S</div>`,
  });
}

export function MapView({ suppliers, sites, trucks }: MapViewProps) {
  const supplierIcon = useMemo(() => createSupplierIcon(), []);

  return (
    <div className="relative w-full h-full bg-surface">
      <MapContainer
        center={VIJAYAWADA_CENTER}
        zoom={13}
        className="w-full h-full z-0"
        zoomControl={true}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/">CARTO</a>'
          url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
        />

        {/* Active truck route polylines */}
        {trucks.map((truck) => {
          if (!truck.activeLeg || truck.activeLeg.geometry.length < 2) return null;
          const positions: [number, number][] = truck.activeLeg.geometry.map((pt) => [
            pt[1],
            pt[0],
          ]);
          const isToSite = truck.activeLeg.kind === 'to_site';
          return (
            <Polyline
              key={`route_${truck.id}`}
              positions={positions}
              pathOptions={{
                color: isToSite ? '#22D3EE' : '#F59E0B',
                weight: isToSite ? 3.5 : 2.5,
                opacity: 0.85,
                dashArray: isToSite ? undefined : '6 6',
              }}
            />
          );
        })}

        {/* 3 Regional Suppliers */}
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
                    <div key={item} className="flex items-center justify-between font-mono text-[11px]">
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

        {/* 12 Relief Sites */}
        {sites.map((site) => {
          const color = TIER_COLORS[site.tier];
          const totalNeed =
            site.needs.Water + site.needs.Medkits + site.needs.Food + site.needs.Blankets;
          return (
            <CircleMarker
              key={site.id}
              center={[site.lat, site.lng]}
              radius={site.tier === 'Hospital' ? 9 : site.tier === 'Shelter' ? 8 : 7}
              pathOptions={{
                color,
                fillColor: color,
                fillOpacity: totalNeed > 0 ? 0.85 : 0.45,
                weight: site.vulnerable ? 2.5 : 1.5,
              }}
            >
              <Popup>
                <div className="min-w-[210px] space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-on-surface">{site.name}</span>
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated text-on-surface-muted border border-outline">
                      {site.tier}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-on-surface-muted">
                    <span>Pop: {site.population.toLocaleString()} (Simulated)</span>
                    {site.vulnerable && (
                      <span className="text-warning font-medium">Vulnerable</span>
                    )}
                  </div>
                  <div className="border-t border-outline pt-1 space-y-1">
                    {SUPPLY_ITEMS.map((item) => (
                      <div key={item} className="flex items-center justify-between font-mono text-[11px]">
                        <span className="text-on-surface-muted">{item}</span>
                        <span className="text-on-surface">
                          Need {site.needs[item]} / Delivered {site.delivered[item]}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}

        {/* 6 Moving Trucks */}
        {trucks.map((truck) => (
          <Marker
            key={truck.id}
            position={[truck.lat, truck.lng]}
            icon={createTruckIcon(truck)}
          >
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
                    <div key={item} className="flex items-center justify-between font-mono text-[11px]">
                      <span className="text-on-surface-muted">{item}</span>
                      <span className="text-on-surface">{truck.cargo[item]}</span>
                    </div>
                  ))}
                </div>
              </div>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {/* Bottom-left Map Legend (spells out Water, Medkits, Food, Blankets) */}
      <div className="absolute bottom-3 left-3 z-[400] bg-surface-panel/95 border border-outline rounded p-grid-1 max-w-[270px] shadow-lg">
        <div className="font-label text-section-label uppercase text-on-surface-muted mb-1">
          Map Legend
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-body-sm">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-primary-container border border-primary inline-block" />
            <span>Regional Supplier</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-surface-elevated border border-outline-strong inline-block" />
            <span>Truck (Simulated)</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-danger inline-block" />
            <span>Hospital</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-warning inline-block" />
            <span>Shelter</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-primary inline-block" />
            <span>Village</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-on-surface-muted inline-block" />
            <span>Depot</span>
          </div>
        </div>
        <div className="mt-1.5 pt-1 border-t border-outline text-[11px] text-on-surface-muted">
          Supplies tracked: Water, Medkits, Food, Blankets
        </div>
      </div>
    </div>
  );
}
