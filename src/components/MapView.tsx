import { useEffect, useMemo, useState } from 'react';
import { MapContainer, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { SAVED_FLOOD_SHAPES } from '../data/floodShapes';
import { VIJAYAWADA_CENTER } from '../data/vijayawada';
import { clampFloodPolygon } from '../engine/floodReroute';
import type { LiveGdacsAlert } from '../engine/liveHazards';
import type {
  ActiveFlood,
  FloodShape,
  LatLng,
  LngLat,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  Truck,
  WeatherHazardReading,
} from '../types/domain';
import { FloodLayer } from './map/FloodLayer';
import { FloodPicker } from './map/FloodPicker';
import { GdacsLayer } from './map/GdacsLayer';
import { MapLegend } from './map/MapLegend';
import { SiteLayer } from './map/SiteLayer';
import { SupplierLayer } from './map/SupplierLayer';
import { TruckLayer } from './map/TruckLayer';
import { WeatherLayer } from './map/WeatherLayer';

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
      onAddPoint([Number(e.latlng.lng.toFixed(6)), Number(e.latlng.lat.toFixed(6))]);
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
        <WeatherLayer weatherReadings={weatherReadings} weatherSourceLabel={weatherSourceLabel} />
        <FloodLayer
          activeFloods={activeFloods}
          injectFloodOpen={injectFloodOpen}
          onlineMode={onlineMode}
          drawMode={drawMode}
          previewShape={previewShape}
          drawnVertices={drawnVertices}
        />
        <SupplierLayer suppliers={suppliers} />
        <SiteLayer sites={sites} orders={orders} />
        <GdacsLayer
          gdacsEvents={gdacsEvents}
          selectedGdacsId={selectedGdacsId}
          onSelectGdacsEvent={onSelectGdacsEvent}
        />
        <TruckLayer trucks={trucks} />
      </MapContainer>

      {injectFloodOpen && (
        <FloodPicker
          onlineMode={onlineMode}
          drawMode={drawMode}
          floodShapes={floodShapes}
          activePreviewShapeId={activePreviewShapeId}
          activeFloodCount={activeFloods.length}
          drawnVertices={drawnVertices}
          onSetDrawMode={setDrawMode}
          onSelectShape={setPreviewShapeId}
          onInjectSavedFlood={onInjectSavedFlood}
          onClearFloods={onClearFloods}
          onResetDrawn={() => setDrawnVertices([])}
          onApplyDrawn={handleApplyDrawn}
          onClose={onCloseInjectFlood}
        />
      )}

      <MapLegend />
    </div>
  );
}
