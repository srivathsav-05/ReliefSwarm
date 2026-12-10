import { memo } from 'react';
import { Polygon, Popup } from 'react-leaflet';
import type { ActiveFlood, FloodShape, LngLat } from '../../types/domain';

interface FloodLayerProps {
  activeFloods: ActiveFlood[];
  injectFloodOpen: boolean;
  onlineMode: boolean;
  drawMode: boolean;
  previewShape: FloodShape | undefined;
  drawnVertices: LngLat[];
}

export const FloodLayer = memo(function FloodLayer({
  activeFloods,
  injectFloodOpen,
  onlineMode,
  drawMode,
  previewShape,
  drawnVertices,
}: FloodLayerProps) {
  return (
    <>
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
    </>
  );
});
