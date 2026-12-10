import { memo, useCallback, useEffect, useMemo, useState } from 'react';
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

function MapLayers(
  props: MapViewProps & {
    drawMode: boolean;
    previewShape: FloodShape | undefined;
    drawnVertices: LngLat[];
  }
) {
  return (
    <>
      <WeatherLayer
        weatherReadings={props.weatherReadings}
        weatherSourceLabel={props.weatherSourceLabel}
      />
      <FloodLayer
        activeFloods={props.activeFloods}
        injectFloodOpen={props.injectFloodOpen}
        onlineMode={props.onlineMode}
        drawMode={props.drawMode}
        previewShape={props.previewShape}
        drawnVertices={props.drawnVertices}
      />
      <SupplierLayer suppliers={props.suppliers} />
      <SiteLayer sites={props.sites} orders={props.orders} />
      <GdacsLayer
        gdacsEvents={props.gdacsEvents ?? null}
        selectedGdacsId={props.selectedGdacsId ?? null}
        onSelectGdacsEvent={props.onSelectGdacsEvent}
      />
      <TruckLayer trucks={props.trucks} />
    </>
  );
}

export const MapView = memo(function MapView(props: MapViewProps) {
  const {
    activeFloods,
    onlineMode,
    injectFloodOpen,
    mapCenter = VIJAYAWADA_CENTER,
    mapZoom = 13,
    floodShapes = SAVED_FLOOD_SHAPES,
    focusGdacsEvent = null,
    onCloseInjectFlood,
    onInjectSavedFlood,
    onInjectDrawnFlood,
    onClearFloods,
  } = props;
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

  const handleAddPoint = useCallback((pt: LngLat) => setDrawnVertices((prev) => [...prev, pt]), []);
  const handleResetDrawn = useCallback(() => setDrawnVertices([]), []);
  const handleApplyDrawn = useCallback(() => {
    if (drawnVertices.length < 3) return;
    onInjectDrawnFlood(clampFloodPolygon(drawnVertices).polygon);
    setDrawnVertices([]);
    setDrawMode(false);
  }, [drawnVertices, onInjectDrawnFlood]);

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
          onAddPoint={handleAddPoint}
        />
        <MapLayers
          {...props}
          drawMode={drawMode}
          previewShape={previewShape}
          drawnVertices={drawnVertices}
        />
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
          onResetDrawn={handleResetDrawn}
          onApplyDrawn={handleApplyDrawn}
          onClose={onCloseInjectFlood}
        />
      )}
      <MapLegend />
    </div>
  );
});
