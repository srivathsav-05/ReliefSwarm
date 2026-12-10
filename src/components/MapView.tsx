import L from 'leaflet';
import { Check, Pencil, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  CircleMarker,
  MapContainer,
  Marker,
  Polygon,
  Polyline,
  Popup,
  TileLayer,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { SAVED_FLOOD_SHAPES } from '../data/floodShapes';
import { VIJAYAWADA_CENTER } from '../data/vijayawada';
import { clampFloodPolygon } from '../engine/floodReroute';
import { isNearAndhraPradesh } from './panel/LiveHazardsCard';
import type { LiveGdacsAlert } from '../engine/liveHazards';
import type {
  ActiveFlood,
  FloodShape,
  LatLng,
  LngLat,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  SiteTier,
  Truck,
  WeatherHazardReading,
} from '../types/domain';
import { SUPPLY_ITEMS } from '../types/domain';

interface MapViewProps {
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  orders: ReliefOrder[];
  trucks: Truck[];
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  weatherSourceLabel: string;
  onlineMode: boolean;
  injectFloodOpen: boolean;
  mapCenter?: LatLng;
  mapZoom?: number;
  floodShapes?: FloodShape[];
  gdacsEvents?: LiveGdacsAlert[] | null;
  selectedGdacsId?: string | null;
  focusGdacsEvent?: LiveGdacsAlert | null;
  onSelectGdacsEvent?: (ev: LiveGdacsAlert) => void;
  onCloseInjectFlood: () => void;
  onInjectSavedFlood: (shapeId: string) => void;
  onInjectDrawnFlood: (polygon: LngLat[]) => void;
  onClearFloods: () => void;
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
    truck.status === 'holding'
      ? '#FB7185'
      : truck.status === 'en_route_site'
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

function createGdacsIcon(alertLevel: string, isActive: boolean, isSelected: boolean): L.DivIcon {
  const color =
    alertLevel.toLowerCase() === 'red'
      ? '#EF4444'
      : alertLevel.toLowerCase() === 'orange'
        ? '#F59E0B'
        : '#22D3EE';
  const opacity = isActive || isSelected ? '1' : '0.45';
  const ring = isSelected ? 'box-shadow:0 0 0 3px #22D3EE;' : '';
  return L.divIcon({
    className: 'truck-div-icon',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:#0B0F17;border:2px solid ${color};opacity:${opacity};${ring}display:flex;align-items:center;justify-content:center;"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg></div>`,
  });
}

function DrawClickHandler({
  enabled,
  onAddPoint,
}: {
  enabled: boolean;
  onAddPoint: (pt: LngLat) => void;
}) {
  useMapEvents({
    click(e) {
      if (!enabled) return;
      onAddPoint([e.latlng.lng, e.latlng.lat]);
    },
  });
  return null;
}

function MapViewportSync({
  center,
  zoom,
  focusEvent,
}: {
  center: LatLng;
  zoom: number;
  focusEvent?: LiveGdacsAlert | null;
}) {
  const map = useMap();
  useEffect(() => {
    if (focusEvent) {
      map.setView([focusEvent.lat, focusEvent.lng], 7);
      return;
    }
    map.setView(center, zoom);
  }, [map, center, zoom, focusEvent]);
  return null;
}

export function MapView({
  suppliers,
  sites,
  orders,
  trucks,
  activeFloods,
  weatherReadings,
  weatherSourceLabel,
  onlineMode,
  injectFloodOpen,
  mapCenter = VIJAYAWADA_CENTER,
  mapZoom = 13,
  floodShapes = SAVED_FLOOD_SHAPES,
  gdacsEvents = null,
  selectedGdacsId = null,
  focusGdacsEvent = null,
  onSelectGdacsEvent,
  onCloseInjectFlood,
  onInjectSavedFlood,
  onInjectDrawnFlood,
  onClearFloods,
}: MapViewProps) {
  const supplierIcon = useMemo(() => createSupplierIcon(), []);
  const [previewShapeId, setPreviewShapeId] = useState<string>(floodShapes[0]?.id ?? '');
  const [drawMode, setDrawMode] = useState(false);
  const [drawnVertices, setDrawnVertices] = useState<LngLat[]>([]);

  const activePreviewShapeId = floodShapes.some((s) => s.id === previewShapeId)
    ? previewShapeId
    : (floodShapes[0]?.id ?? '');

  const previewShape = useMemo(
    () => floodShapes.find((s) => s.id === activePreviewShapeId) ?? floodShapes[0],
    [floodShapes, activePreviewShapeId]
  );

  const handleApplyDrawn = () => {
    if (drawnVertices.length < 3) return;
    const { polygon } = clampFloodPolygon(drawnVertices);
    onInjectDrawnFlood(polygon);
    setDrawnVertices([]);
    setDrawMode(false);
  };

  return (
    <div className="relative w-full h-full bg-surface">
      <MapContainer
        center={mapCenter}
        zoom={mapZoom}
        className="w-full h-full z-0"
        zoomControl={true}
        keyboard={true}
      >
        <MapViewportSync center={mapCenter} zoom={mapZoom} focusEvent={focusGdacsEvent} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        <DrawClickHandler
          enabled={injectFloodOpen && onlineMode && drawMode}
          onAddPoint={(pt) => setDrawnVertices((prev) => [...prev, pt])}
        />

        {/* Weather sample points */}
        {weatherReadings.map((wx) => {
          const color =
            wx.precipitationMm > 10 ? '#EF4444' : wx.precipitationMm >= 2 ? '#F59E0B' : '#3B82F6';
          return (
            <CircleMarker
              key={wx.pointId}
              center={[wx.lat, wx.lng]}
              radius={14}
              pathOptions={{
                color,
                fillColor: color,
                fillOpacity: wx.precipitationMm > 2 ? 0.22 : 0.1,
                weight: 1,
                dashArray: '3 3',
              }}
            >
              <Popup>
                <div className="min-w-[190px] space-y-1 text-xs">
                  <div className="font-semibold text-on-surface">{wx.pointName}</div>
                  <div className="font-mono text-primary">
                    {wx.precipitationMm.toFixed(1)} mm/h (risk {wx.risk.toFixed(2)})
                  </div>
                  <div className="text-[11px] text-on-surface-muted">{weatherSourceLabel}</div>
                </div>
              </Popup>
            </CircleMarker>
          );
        })}

        {/* Active Flood Polygons */}
        {activeFloods.map((flood) => (
          <Polygon
            key={flood.id}
            positions={flood.polygon.map((pt) => [pt[1], pt[0]])}
            pathOptions={{
              color: '#EF4444',
              fillColor: '#EF4444',
              fillOpacity: 0.28,
              weight: 2,
            }}
          >
            <Popup>
              <div className="text-xs space-y-1">
                <div className="font-semibold text-danger">Active Flood Zone</div>
                <div className="text-on-surface">{flood.name}</div>
                <div className="font-mono text-[11px] text-on-surface-muted">
                  Source: {flood.source === 'saved' ? 'Saved polygon' : 'Drawn polygon'}
                </div>
              </div>
            </Popup>
          </Polygon>
        ))}

        {/* Preview outline of selected saved flood shape while Inject Flood drawer is open */}
        {injectFloodOpen && !drawMode && previewShape && (
          <Polygon
            positions={previewShape.polygon.map((pt) => [pt[1], pt[0]])}
            pathOptions={{
              color: '#F59E0B',
              fillColor: '#F59E0B',
              fillOpacity: 0.14,
              weight: 2,
              dashArray: '5 5',
            }}
          />
        )}

        {/* In-progress drawn flood polygon preview (Online mode) */}
        {injectFloodOpen && onlineMode && drawMode && drawnVertices.length >= 2 && (
          <Polygon
            positions={drawnVertices.map((pt) => [pt[1], pt[0]])}
            pathOptions={{
              color: '#FB7185',
              fillColor: '#FB7185',
              fillOpacity: 0.18,
              weight: 2,
              dashArray: '4 4',
            }}
          />
        )}

        {/* Active truck route polylines */}
        {trucks.map((truck) => {
          if (!truck.activeLeg || truck.activeLeg.geometry.length < 2) return null;
          const positions: [number, number][] = truck.activeLeg.geometry.map((pt) => [
            pt[1],
            pt[0],
          ]);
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

        {/* 12 Relief Sites */}
        {sites.map((site) => {
          const color = TIER_COLORS[site.tier];
          const totalNeed =
            site.needs.Water + site.needs.Medkits + site.needs.Food + site.needs.Blankets;
          const blockedOrders = orders.filter(
            (o) => o.siteId === site.id && o.status === 'blocked'
          );
          const isBlocked = blockedOrders.length > 0;
          return (
            <CircleMarker
              key={site.id}
              center={[site.lat, site.lng]}
              radius={site.tier === 'Hospital' ? 9 : site.tier === 'Shelter' ? 8 : 7}
              pathOptions={{
                color: isBlocked ? '#EF4444' : color,
                fillColor: color,
                fillOpacity: totalNeed > 0 ? 0.85 : 0.45,
                weight: isBlocked ? 3 : site.vulnerable ? 2.5 : 1.5,
                dashArray: isBlocked ? '3 3' : undefined,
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
                  {isBlocked && (
                    <div className="font-mono text-[11px] px-1.5 py-1 rounded-sm bg-danger-container text-on-danger-container border border-danger/40">
                      BLOCKED: {blockedOrders[0].blockedReason ?? 'cut off by flood'}
                    </div>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-on-surface-muted">
                    <span>
                      Pop: {site.population.toLocaleString()} (
                      {site.populationSource ?? 'Simulated'})
                    </span>
                    {site.vulnerable && (
                      <span className="text-warning font-medium">Vulnerable</span>
                    )}
                  </div>
                  {site.exposedPopulation !== undefined && (
                    <div className="text-[11px] font-mono text-primary">
                      Exposed: ~{site.exposedPopulation.toLocaleString()} (estimate, sev{' '}
                      {site.severity ?? 1})
                    </div>
                  )}
                  <div className="border-t border-outline pt-1 space-y-1">
                    {SUPPLY_ITEMS.map((item) => (
                      <div
                        key={item}
                        className="flex items-center justify-between font-mono text-[11px]"
                      >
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

        {/* GDACS live hazard alert markers */}
        {gdacsEvents &&
          gdacsEvents.map((ev) => {
            const outsideAp = !isNearAndhraPradesh(ev.lat, ev.lng, ev.country);
            return (
              <Marker
                key={`gdacs_${ev.id}`}
                position={[ev.lat, ev.lng]}
                icon={createGdacsIcon(
                  ev.alertLevel,
                  ev.status === 'Active',
                  ev.id === selectedGdacsId
                )}
                eventHandlers={{
                  click: () => onSelectGdacsEvent?.(ev),
                }}
              >
                <Popup>
                  <div className="min-w-[200px] space-y-1 text-xs">
                    <div className="font-semibold text-on-surface">
                      [{ev.type}] {ev.name}
                    </div>
                    <div className="font-mono text-[11px] text-warning">
                      {ev.status} | {ev.alertLevel} | {ev.country}
                    </div>
                    {(ev.fromDate || ev.toDate || ev.date) && (
                      <div className="font-mono text-[10px] text-on-surface-muted">
                        Dates:{' '}
                        {ev.fromDate && ev.toDate && ev.fromDate !== ev.toDate
                          ? `${ev.fromDate} to ${ev.toDate}`
                          : ev.toDate || ev.date}
                      </div>
                    )}
                    {outsideAp && (
                      <div className="font-mono text-[10px] text-warning">
                        Outside the ReliefSwarm operating area: monitoring only
                      </div>
                    )}
                    <a
                      href={ev.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block font-mono text-[11px] text-primary hover:underline"
                    >
                      View GDACS report
                    </a>
                  </div>
                </Popup>
              </Marker>
            );
          })}

        {/* 6 Moving Trucks */}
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
      </MapContainer>

      {/* Inject Flood compact picker overlay */}
      {injectFloodOpen && (
        <div
          role="region"
          aria-label="Inject Flood Zone"
          className="absolute top-3 right-3 z-[450] w-[310px] bg-surface-panel/95 border border-outline-strong rounded p-grid-2 shadow-xl space-y-2"
        >
          <div className="flex items-center justify-between">
            <span className="font-title text-title-sm text-on-surface">Inject Flood Zone</span>
            <button
              type="button"
              onClick={onCloseInjectFlood}
              className="text-on-surface-muted hover:text-on-surface"
              aria-label="Close flood panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {!onlineMode && (
            <div className="font-mono text-[11px] px-2 py-1 rounded-sm bg-surface border border-outline text-warning">
              Offline: saved flood shapes only
            </div>
          )}

          {onlineMode && (
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  setDrawMode(false);
                  setDrawnVertices([]);
                }}
                className={`flex-1 py-1 rounded-sm font-label text-label-sm border ${
                  !drawMode
                    ? 'bg-primary-container border-primary text-on-primary-container'
                    : 'bg-surface border-outline text-on-surface-muted'
                }`}
              >
                Saved Shapes
              </button>
              <button
                type="button"
                onClick={() => setDrawMode(true)}
                className={`flex-1 inline-flex items-center justify-center gap-1 py-1 rounded-sm font-label text-label-sm border ${
                  drawMode
                    ? 'bg-primary-container border-primary text-on-primary-container'
                    : 'bg-surface border-outline text-on-surface-muted'
                }`}
              >
                <Pencil className="w-3 h-3" />
                <span>Draw Polygon</span>
              </button>
            </div>
          )}

          {!drawMode ? (
            <div className="space-y-1.5">
              <div
                role="radiogroup"
                aria-label="Saved flood shapes"
                className="space-y-1 max-h-[190px] overflow-y-auto"
              >
                {floodShapes.map((shape) => (
                  <label
                    key={shape.id}
                    htmlFor={`flood-shape-${shape.id}`}
                    className={`flex items-start gap-2 p-1.5 rounded-sm border cursor-pointer text-xs ${
                      activePreviewShapeId === shape.id
                        ? 'bg-surface-elevated border-primary'
                        : 'bg-surface border-outline hover:border-outline-strong'
                    }`}
                  >
                    <input
                      id={`flood-shape-${shape.id}`}
                      type="radio"
                      name="flood-shape"
                      checked={activePreviewShapeId === shape.id}
                      onChange={() => setPreviewShapeId(shape.id)}
                      className="mt-0.5 text-primary bg-surface border-outline-strong"
                    />
                    <span className="flex-1 min-w-0 block">
                      {shape.name}
                      <span className="block text-[11px] text-on-surface-muted font-normal">
                        {shape.description}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => onInjectSavedFlood(activePreviewShapeId)}
                  aria-label="Apply selected flood zone"
                  className="flex-1 h-8 rounded bg-danger text-on-danger font-label text-label-md hover:opacity-90"
                >
                  Apply Flood
                </button>
                {activeFloods.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearFloods}
                    className="h-8 px-2 rounded bg-surface border border-outline text-on-surface-muted hover:text-on-surface inline-flex items-center gap-1 font-label text-label-sm"
                    title="Clear active floods"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-xs">
              <p className="text-on-surface-muted">
                Click 3 or more points on the map to draw a flood polygon (radius clamped to 1.6 km
                for ORS).
              </p>
              <div className="font-mono text-mono-sm text-primary">
                Vertices selected: {drawnVertices.length}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={drawnVertices.length < 3}
                  onClick={handleApplyDrawn}
                  className="flex-1 h-8 rounded bg-danger text-on-danger font-label text-label-md disabled:opacity-45 inline-flex items-center justify-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Inject Drawn Flood</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDrawnVertices([])}
                  className="h-8 px-2 rounded bg-surface border border-outline text-on-surface-muted"
                >
                  Reset pts
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom-left Map Legend (spells out Water, Medkits, Food, Blankets + unit definitions) */}
      <div className="absolute bottom-3 left-3 z-[400] bg-surface-panel/95 border border-outline rounded p-grid-1 max-w-[320px] shadow-lg">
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
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-2.5 rounded-sm bg-danger/40 border border-danger inline-block" />
            <span>Flood Zone</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border border-agent-weather bg-agent-weather/20 inline-block" />
            <span>Rain Sensor</span>
          </div>
        </div>
        <div className="mt-1.5 pt-1 border-t border-outline text-[10px] text-on-surface-muted space-y-0.5">
          <div>
            <span className="text-on-surface">Water:</span> 20 L can |{' '}
            <span className="text-on-surface">Food:</span> family ration kit (5 people, 1 day)
          </div>
          <div>
            <span className="text-on-surface">Medkits:</span> 1 kit |{' '}
            <span className="text-on-surface">Blankets:</span> 1 blanket (planning assumptions)
          </div>
        </div>
      </div>
    </div>
  );
}
