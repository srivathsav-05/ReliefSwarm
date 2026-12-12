import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { MapContainer, useMap, useMapEvents } from 'react-leaflet';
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
import { OfflineBasemapLayer, useOfflineBasemapState } from './map/OfflineBasemapLayer';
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

function MapOverlays({
  props,
  drawMode,
  setDrawMode,
  activePreviewShapeId,
  setPreviewShapeId,
  drawnVertices,
  handleResetDrawn,
  handleApplyDrawn,
  useFallbackBasemap,
}: {
  props: MapViewProps;
  drawMode: boolean;
  setDrawMode: (v: boolean) => void;
  activePreviewShapeId: string;
  setPreviewShapeId: (v: string) => void;
  drawnVertices: LngLat[];
  handleResetDrawn: () => void;
  handleApplyDrawn: () => void;
  useFallbackBasemap: boolean;
}) {
  return (
    <>
      {props.injectFloodOpen && (
        <FloodPicker
          onlineMode={props.onlineMode}
          drawMode={drawMode}
          floodShapes={props.floodShapes ?? SAVED_FLOOD_SHAPES}
          activePreviewShapeId={activePreviewShapeId}
          activeFloodCount={props.activeFloods.length}
          drawnVertices={drawnVertices}
          onSetDrawMode={setDrawMode}
          onSelectShape={setPreviewShapeId}
          onInjectSavedFlood={props.onInjectSavedFlood}
          onClearFloods={props.onClearFloods}
          onResetDrawn={handleResetDrawn}
          onApplyDrawn={handleApplyDrawn}
          onClose={props.onCloseInjectFlood}
        />
      )}
      <MapLegend />
      {useFallbackBasemap && (
        <div
          role="status"
          className="absolute top-3 right-3 z-[900] rounded bg-surface/95 border border-outline px-2 py-1 font-mono text-[11px] text-on-surface shadow-sm"
        >
          Offline fallback basemap (district outline)
        </div>
      )}
    </>
  );
}

export const MapView = memo(function MapView(props: MapViewProps) {
  const {
    onlineMode,
    injectFloodOpen,
    mapCenter = VIJAYAWADA_CENTER,
    mapZoom = 13,
    floodShapes = SAVED_FLOOD_SHAPES,
    focusGdacsEvent = null,
    onInjectDrawnFlood,
  } = props;
  const [previewShapeId, setPreviewShapeId] = useState<string>(floodShapes[0]?.id ?? '');
  const [drawMode, setDrawMode] = useState(false);
  const [drawnVertices, setDrawnVertices] = useState<LngLat[]>([]);
  const { useFallbackBasemap, onTileError, onTileLoad } = useOfflineBasemapState();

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
        style={{ backgroundColor: useFallbackBasemap ? '#e8edf2' : undefined }}
        zoomControl={true}
        keyboard={true}
      >
        <MapViewportSync center={mapCenter} zoom={mapZoom} focusEvent={focusGdacsEvent} />
        <OfflineBasemapLayer
          useFallbackBasemap={useFallbackBasemap}
          onTileError={onTileError}
          onTileLoad={onTileLoad}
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
      <MapOverlays
        props={props}
        drawMode={drawMode}
        setDrawMode={setDrawMode}
        activePreviewShapeId={activePreviewShapeId}
        setPreviewShapeId={setPreviewShapeId}
        drawnVertices={drawnVertices}
        handleResetDrawn={handleResetDrawn}
        handleApplyDrawn={handleApplyDrawn}
        useFallbackBasemap={useFallbackBasemap}
      />
    </div>
  );
});
