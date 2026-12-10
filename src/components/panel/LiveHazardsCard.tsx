import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';
import type { LiveHazardsFeed } from '../../engine/liveHazards';

interface LiveHazardsCardProps {
  feed: LiveHazardsFeed | null;
  refreshing: boolean;
  onRefresh: () => void;
}

function isNearAndhraPradesh(lat: number, lng: number, country: string): boolean {
  const inApBox = lat >= 12.5 && lat <= 19.2 && lng >= 76.5 && lng <= 84.8;
  return inApBox && country.toLowerCase().includes('india');
}

function formatFetchedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return d.toISOString().slice(11, 16) + ' UTC';
}

export function LiveHazardsCard({ feed, refreshing, onRefresh }: LiveHazardsCardProps) {
  if (!feed) return null;

  const gdacsList = feed.gdacsEvents;
  const apAlerts = gdacsList
    ? gdacsList.filter((ev) => isNearAndhraPradesh(ev.lat, ev.lng, ev.country))
    : [];

  return (
    <section
      aria-label="Live Hazards"
      className="rounded bg-surface border border-warning/50 p-grid-2 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
          <span className="font-label text-section-label uppercase text-on-surface">
            Live Hazards
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] text-on-surface-muted">
            Fetched {formatFetchedTime(feed.fetchedAt)}
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            aria-label="Refresh live hazards"
            className="h-6 px-2 rounded-sm bg-surface-panel border border-outline-strong text-[10px] font-mono text-on-surface hover:border-primary inline-flex items-center gap-1 disabled:opacity-45"
          >
            <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Rainfall per point */}
      <div className="rounded-sm bg-surface-panel border border-outline p-1.5 space-y-1 text-[11px]">
        <div className="font-mono text-[10px] uppercase text-on-surface-muted">
          Open-Meteo Current Rain
        </div>
        {feed.weatherReadings === null ? (
          <div className="font-mono text-danger">
            unavailable (
            {feed.errors.find((e) => e.toLowerCase().includes('rain')) ?? 'feed unreachable'})
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-mono">
            {feed.weatherReadings.map((pt) => (
              <div key={pt.pointId} className="flex justify-between gap-1">
                <span className="text-on-surface-muted truncate">{pt.pointName}</span>
                <span className="text-on-surface shrink-0">
                  {pt.precipitationMm.toFixed(1)} mm/h
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* GloFAS Discharge */}
      <div className="rounded-sm bg-surface-panel border border-outline p-1.5 flex items-center justify-between text-[11px] font-mono">
        <span className="text-on-surface-muted">GloFAS River Discharge</span>
        {feed.riverDischargeM3s === null ? (
          <span className="text-danger">
            unavailable (
            {feed.errors.find((e) => e.toLowerCase().includes('glofas')) ?? 'feed unreachable'})
          </span>
        ) : (
          <span className="text-on-surface">{feed.riverDischargeM3s.toFixed(1)} m3/s</span>
        )}
      </div>

      {/* GDACS Alerts */}
      <div className="rounded-sm bg-surface-panel border border-outline p-1.5 space-y-1 text-[11px]">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] uppercase text-on-surface-muted">
            GDACS Alerts (FL / TC)
          </span>
          {gdacsList !== null && apAlerts.length === 0 && (
            <span className="font-mono text-[10px] text-success">
              No active alerts in Andhra Pradesh
            </span>
          )}
        </div>
        {gdacsList === null ? (
          <div className="font-mono text-danger">
            unavailable (
            {feed.errors.find((e) => e.toLowerCase().includes('gdacs')) ?? 'feed unreachable'})
          </div>
        ) : gdacsList.length === 0 ? (
          <div className="text-on-surface-muted">No active Orange/Red GDACS events globally.</div>
        ) : (
          <ul className="space-y-1 max-h-[140px] overflow-y-auto pr-0.5">
            {gdacsList.map((ev) => (
              <li
                key={ev.id}
                className="flex items-center justify-between gap-2 border-b border-outline/60 pb-1 last:border-b-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="text-on-surface font-medium truncate">
                    [{ev.type}] {ev.name}
                  </div>
                  <div className="font-mono text-[10px] text-on-surface-muted">
                    {ev.alertLevel} | {ev.country} {ev.date ? `| ${ev.date}` : ''}
                  </div>
                </div>
                <a
                  href={ev.url}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-[10px] text-primary hover:underline inline-flex items-center gap-0.5 shrink-0"
                >
                  <span>Source</span>
                  <ExternalLink className="w-2.5 h-2.5" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
