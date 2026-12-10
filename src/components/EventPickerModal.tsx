import { Calendar, Layers, Radio, X } from 'lucide-react';

export type ScenarioChoiceId = 'vijayawada-scripted' | 'nellore-2023-michaung' | 'live-andhra';

interface EventPickerModalProps {
  open: boolean;
  currentChoice: ScenarioChoiceId;
  loadingReplay: boolean;
  onSelect: (choice: ScenarioChoiceId) => void;
  onClose: () => void;
}

export function EventPickerModal({
  open,
  currentChoice,
  loadingReplay,
  onSelect,
  onClose,
}: EventPickerModalProps) {
  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="event-picker-title"
      className="fixed inset-0 z-[1200] bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-md bg-surface-panel border border-outline shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-outline flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-primary" aria-hidden="true" />
            <h2 id="event-picker-title" className="font-title text-title-md text-on-surface">
              Select Relief Scenario
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scenario picker"
            className="p-1 rounded text-on-surface-muted hover:text-on-surface"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2.5">
          <button
            type="button"
            disabled={loadingReplay}
            onClick={() => onSelect('vijayawada-scripted')}
            className={`w-full text-left p-3 rounded border transition-colors ${
              currentChoice === 'vijayawada-scripted'
                ? 'bg-primary-container/30 border-primary'
                : 'bg-surface border-outline hover:border-outline-strong'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-title text-title-sm text-on-surface">
                Scripted demo (Vijayawada)
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated border border-outline text-on-surface-muted">
                Simulated + 2024 Rain
              </span>
            </div>
            <p className="text-xs text-on-surface-muted mt-1">
              12 relief sites, 6 trucks, 3 Regional Suppliers, GGH Hospital scarcity headline, and 5
              Budameru/Krishna flood shapes.
            </p>
          </button>

          <button
            type="button"
            disabled={loadingReplay}
            onClick={() => onSelect('nellore-2023-michaung')}
            className={`w-full text-left p-3 rounded border transition-colors ${
              currentChoice === 'nellore-2023-michaung'
                ? 'bg-primary-container/30 border-primary'
                : 'bg-surface border-outline hover:border-outline-strong'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-title text-title-sm text-on-surface inline-flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                Replay: Nellore Cyclone Michaung (Dec 3-6, 2023)
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-success-container text-on-success-container border border-success/40">
                Real Data (Offline)
              </span>
            </div>
            <p className="text-xs text-on-surface-muted mt-1">
              Census 2011 mandal populations (Indukurpet, Kovur, Buchireddipalem, Kodavalur,
              Muthukur), Open-Meteo rainfall, GloFAS river discharge, and OSM Overpass hospitals.
              Fleet and supplier stock are Simulated.
            </p>
          </button>

          <button
            type="button"
            disabled={loadingReplay}
            onClick={() => onSelect('live-andhra')}
            className={`w-full text-left p-3 rounded border transition-colors ${
              currentChoice === 'live-andhra'
                ? 'bg-primary-container/30 border-primary'
                : 'bg-surface border-outline hover:border-outline-strong'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-title text-title-sm text-on-surface inline-flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 text-warning" aria-hidden="true" />
                Live: Current Hazards (Open-Meteo + GloFAS + GDACS)
              </span>
              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-warning-container text-on-warning-container border border-warning/40">
                Live Feeds
              </span>
            </div>
            <p className="text-xs text-on-surface-muted mt-1">
              Fetches live Open-Meteo rainfall, GloFAS river discharge, and GDACS flood/cyclone
              alerts (with cached offline fallback). Fleet and stock remain Simulated.
            </p>
          </button>
        </div>

        <div className="px-4 py-2.5 bg-surface border-t border-outline flex items-center justify-between text-[11px] text-on-surface-muted">
          <span>
            {loadingReplay
              ? 'Loading cached scenario snapshot...'
              : 'Replay mode makes zero live network calls.'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded bg-surface-elevated border border-outline text-on-surface hover:border-primary font-label text-label-sm"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
