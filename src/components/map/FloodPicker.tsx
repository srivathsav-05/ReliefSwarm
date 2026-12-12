import { Check, Pencil, Trash2, X } from 'lucide-react';
import type { FloodShape, LngLat } from '../../types/domain';

interface FloodPickerProps {
  onlineMode: boolean;
  drawMode: boolean;
  floodShapes: FloodShape[];
  activePreviewShapeId: string;
  activeFloodCount: number;
  drawnVertices: LngLat[];
  onSetDrawMode: (draw: boolean) => void;
  onSelectShape: (shapeId: string) => void;
  onInjectSavedFlood: (shapeId: string) => void;
  onClearFloods: () => void;
  onResetDrawn: () => void;
  onApplyDrawn: () => void;
  onClose: () => void;
}

function SavedShapePicker({
  floodShapes,
  activePreviewShapeId,
  activeFloodCount,
  onSelectShape,
  onInjectSavedFlood,
  onClearFloods,
}: {
  floodShapes: FloodShape[];
  activePreviewShapeId: string;
  activeFloodCount: number;
  onSelectShape: (shapeId: string) => void;
  onInjectSavedFlood: (shapeId: string) => void;
  onClearFloods: () => void;
}) {
  return (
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
              onChange={() => onSelectShape(shape.id)}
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
        {activeFloodCount > 0 && (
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
  );
}

function DrawnPolygonPicker({
  drawnVerticesCount,
  onApplyDrawn,
  onResetDrawn,
}: {
  drawnVerticesCount: number;
  onApplyDrawn: () => void;
  onResetDrawn: () => void;
}) {
  return (
    <div className="space-y-2 text-xs">
      <p className="text-on-surface-muted">
        Click 3 or more points on the map to draw a flood polygon (radius clamped to 1.6 km for
        ORS).
      </p>
      <div className="font-mono text-mono-sm text-primary">
        Vertices selected: {drawnVerticesCount}
      </div>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={drawnVerticesCount < 3}
          onClick={onApplyDrawn}
          className="flex-1 h-8 rounded bg-danger text-on-danger font-label text-label-md disabled:opacity-45 inline-flex items-center justify-center gap-1"
        >
          <Check className="w-3.5 h-3.5" />
          <span>Inject Drawn Flood</span>
        </button>
        <button
          type="button"
          onClick={onResetDrawn}
          className="h-8 px-2 rounded bg-surface border border-outline text-on-surface-muted"
        >
          Reset pts
        </button>
      </div>
    </div>
  );
}

function FloodPickerModeTabs({
  drawMode,
  onSetDrawMode,
  onResetDrawn,
}: {
  drawMode: boolean;
  onSetDrawMode: (v: boolean) => void;
  onResetDrawn: () => void;
}) {
  return (
    <div className="flex gap-1">
      <button
        type="button"
        onClick={() => {
          onSetDrawMode(false);
          onResetDrawn();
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
        onClick={() => onSetDrawMode(true)}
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
  );
}

export function FloodPicker(props: FloodPickerProps) {
  const {
    onlineMode,
    drawMode,
    floodShapes,
    activePreviewShapeId,
    activeFloodCount,
    drawnVertices,
    onSetDrawMode,
    onSelectShape,
    onInjectSavedFlood,
    onClearFloods,
    onResetDrawn,
    onApplyDrawn,
    onClose,
  } = props;
  return (
    <div
      role="region"
      aria-label="Inject Flood Zone"
      className="absolute top-3 right-3 z-[450] w-[310px] bg-surface-panel/95 border border-outline-strong rounded p-grid-2 shadow-xl space-y-2"
    >
      <div className="flex items-center justify-between">
        <span className="font-title text-title-sm text-on-surface">Inject Flood Zone</span>
        <button
          type="button"
          onClick={onClose}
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
        <FloodPickerModeTabs
          drawMode={drawMode}
          onSetDrawMode={onSetDrawMode}
          onResetDrawn={onResetDrawn}
        />
      )}
      {!drawMode ? (
        <SavedShapePicker
          floodShapes={floodShapes}
          activePreviewShapeId={activePreviewShapeId}
          activeFloodCount={activeFloodCount}
          onSelectShape={onSelectShape}
          onInjectSavedFlood={(id) => {
            onInjectSavedFlood(id);
            onClose();
          }}
          onClearFloods={onClearFloods}
        />
      ) : (
        <DrawnPolygonPicker
          drawnVerticesCount={drawnVertices.length}
          onApplyDrawn={() => {
            onApplyDrawn();
            onClose();
          }}
          onResetDrawn={onResetDrawn}
        />
      )}
    </div>
  );
}
