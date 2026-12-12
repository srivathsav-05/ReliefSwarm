import { AlertTriangle, ExternalLink, RefreshCw } from 'lucide-react';
import type { LiveGdacsAlert, LiveHazardsFeed } from '../../engine/liveHazards';

interface LiveHazardsCardProps {
  feed: LiveHazardsFeed | null;
  refreshing: boolean;
  onRefresh: () => void;
  nextUpdateSec?: number | null;
  selectedEventId?: string | null;
  onSelectEvent?: (ev: LiveGdacsAlert) => void;
}

function formatCountdown(sec: number): string {
  const clamped = Math.max(0, Math.floor(sec));
  const m = Math.floor(clamped / 60);
  const s = String(clamped % 60).padStart(2, '0');
  return `${m}:${s}`;
}

export function isNearAndhraPradesh(lat: number, lng: number, country: string): boolean {
  const inApBox = lat >= 12.5 && lat <= 19.2 && lng >= 76.5 && lng <= 84.8;
  return inApBox && country.toLowerCase().includes('india');
}

function formatFetchedTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
  return `${hhmm} IST`;
}

function formatDateRange(fromDate: string, toDate: string): string {
  if (!fromDate && !toDate) return '';
  if (!fromDate || fromDate === toDate) return toDate || fromDate;
  return `${fromDate} to ${toDate}`;
}

function LiveRainSection({ feed }: { feed: LiveHazardsFeed }) {
  return (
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
        <div className="grid grid-cols-1 gap-y-0.5 font-mono">
          {feed.weatherReadings.map((pt) => (
            <div key={pt.pointId} className="flex justify-between gap-2 min-w-0">
              <span title={pt.pointName} className="text-on-surface-muted truncate">
                {pt.pointName}
              </span>
              <span className="text-on-surface shrink-0">{pt.precipitationMm.toFixed(1)} mm/h</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function GdacsEventRow({
  ev,
  isSelected,
  onSelectEvent,
}: {
  ev: LiveGdacsAlert;
  isSelected: boolean;
  onSelectEvent?: (ev: LiveGdacsAlert) => void;
}) {
  const range = formatDateRange(ev.fromDate, ev.toDate || ev.date);
  return (
    <li
      aria-current={isSelected ? 'true' : undefined}
      className={`flex items-center justify-between gap-2 border-b border-outline/60 pb-1 last:border-b-0 last:pb-0 rounded-sm px-1 ${
        isSelected ? 'bg-primary/10 border border-primary/60' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => onSelectEvent?.(ev)}
        className="min-w-0 flex-1 text-left focus:outline-none focus-visible:ring-1 focus-visible:ring-primary rounded-sm"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`font-mono text-[9px] px-1 py-0.25 rounded-sm shrink-0 ${
              ev.status === 'Active'
                ? 'bg-danger-container text-on-danger-container border border-danger/60'
                : 'bg-surface text-on-surface-muted border border-outline'
            }`}
          >
            {ev.status}
          </span>
          <span className="text-on-surface font-medium truncate">
            [{ev.type}] {ev.name}
          </span>
        </div>
        <div className="font-mono text-[10px] text-on-surface-muted">
          {ev.alertLevel} | {ev.country}
          {range ? ` | ${range}` : ''}
        </div>
      </button>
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
  );
}

function SelectedGdacsNotice({ selectedEvent }: { selectedEvent: LiveGdacsAlert }) {
  const outsideAp = !isNearAndhraPradesh(
    selectedEvent.lat,
    selectedEvent.lng,
    selectedEvent.country
  );
  return (
    <div
      role="status"
      className={`font-mono text-[10px] rounded-sm px-1.5 py-1 border ${
        outsideAp
          ? 'bg-warning-container/40 border-warning/60 text-warning'
          : 'bg-surface border-primary/50 text-primary'
      }`}
    >
      {outsideAp
        ? 'Outside the ReliefSwarm operating area: monitoring only'
        : `Focused on [${selectedEvent.type}] ${selectedEvent.name} (Andhra Pradesh monitoring region)`}
    </div>
  );
}

function LiveGdacsSection({
  feed,
  selectedEventId,
  onSelectEvent,
}: {
  feed: LiveHazardsFeed;
  selectedEventId: string | null;
  onSelectEvent?: (ev: LiveGdacsAlert) => void;
}) {
  const gdacsList = feed.gdacsEvents;
  if (gdacsList === null) {
    return (
      <div className="rounded-sm bg-surface-panel border border-outline p-1.5 space-y-1 text-[11px]">
        <div className="font-mono text-[10px] uppercase text-on-surface-muted">
          GDACS Alerts (FL / TC)
        </div>
        <div className="font-mono text-danger">
          unavailable (
          {feed.errors.find((e) => e.toLowerCase().includes('gdacs')) ?? 'feed unreachable'})
        </div>
      </div>
    );
  }
  const apAlerts = gdacsList.filter((ev) => isNearAndhraPradesh(ev.lat, ev.lng, ev.country));
  const activeCount = gdacsList.filter((ev) => ev.status === 'Active').length;
  const selectedEvent = selectedEventId
    ? (gdacsList.find((ev) => ev.id === selectedEventId) ?? null)
    : null;

  return (
    <div className="rounded-sm bg-surface-panel border border-outline p-1.5 space-y-1 text-[11px]">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] uppercase text-on-surface-muted">
          GDACS Alerts (FL / TC)
        </span>
        {apAlerts.length === 0 && (
          <span className="font-mono text-[10px] text-success">
            No active alerts in Andhra Pradesh
          </span>
        )}
      </div>
      {gdacsList.length === 0 ? (
        <div className="text-on-surface-muted">
          No Orange/Red flood or cyclone alerts for the next 14 days (GDACS)
        </div>
      ) : (
        <div className="space-y-1">
          {activeCount === 0 && (
            <div className="font-mono text-[10px] text-on-surface-muted">
              No active flood or cyclone alerts
            </div>
          )}
          <ul className="space-y-1 max-h-[140px] overflow-y-auto pr-0.5">
            {gdacsList.map((ev) => (
              <GdacsEventRow
                key={ev.id}
                ev={ev}
                isSelected={ev.id === selectedEventId}
                onSelectEvent={onSelectEvent}
              />
            ))}
          </ul>
          {selectedEvent && <SelectedGdacsNotice selectedEvent={selectedEvent} />}
        </div>
      )}
    </div>
  );
}

export function LiveHazardsCard({
  feed,
  refreshing,
  onRefresh,
  nextUpdateSec = null,
  selectedEventId = null,
  onSelectEvent,
}: LiveHazardsCardProps) {
  if (!feed) return null;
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
            {nextUpdateSec !== null ? ` | Next update in ${formatCountdown(nextUpdateSec)}` : ''}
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

      <LiveRainSection feed={feed} />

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

      <LiveGdacsSection
        feed={feed}
        selectedEventId={selectedEventId}
        onSelectEvent={onSelectEvent}
      />
    </section>
  );
}
