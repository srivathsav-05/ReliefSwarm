import { memo } from 'react';

export const MapLegend = memo(function MapLegend() {
  return (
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
  );
});
