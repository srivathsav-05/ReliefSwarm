import { memo } from 'react';
import L from 'leaflet';
import { Marker, Popup } from 'react-leaflet';
import type { LiveGdacsAlert } from '../../engine/liveHazards';
import { isNearAndhraPradesh } from '../panel/LiveHazardsCard';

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

interface GdacsLayerProps {
  gdacsEvents: LiveGdacsAlert[] | null;
  selectedGdacsId: string | null;
  onSelectGdacsEvent?: (ev: LiveGdacsAlert) => void;
}

export const GdacsLayer = memo(function GdacsLayer({
  gdacsEvents,
  selectedGdacsId,
  onSelectGdacsEvent,
}: GdacsLayerProps) {
  if (!gdacsEvents || gdacsEvents.length === 0) return null;
  return (
    <>
      {gdacsEvents.map((ev) => {
        const outsideAp = !isNearAndhraPradesh(ev.lat, ev.lng, ev.country);
        return (
          <Marker
            key={`gdacs_${ev.id}`}
            position={[ev.lat, ev.lng]}
            icon={createGdacsIcon(ev.alertLevel, ev.status === 'Active', ev.id === selectedGdacsId)}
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
    </>
  );
});
