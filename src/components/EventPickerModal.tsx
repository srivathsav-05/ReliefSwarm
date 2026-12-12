import { Calendar, Layers, Radio, X } from 'lucide-react';

export type ScenarioChoiceId = 'vijayawada-scripted' | 'nellore-2023-michaung' | 'live-andhra';

interface EventPickerModalProps {
  open: boolean;
  currentChoice: ScenarioChoiceId;
  loadingReplay: boolean;
  onSelect: (choice: ScenarioChoiceId) => void;
  onClose: () => void;
}

function ScenarioOptionCard({
  choice,
  title,
  badge,
  badgeClass,
  description,
  icon,
  selected,
  disabled,
  onSelect,
}: {
  choice: ScenarioChoiceId;
  title: string;
  badge: string;
  badgeClass: string;
  description: string;
  icon?: React.ReactNode;
  selected: boolean;
  disabled: boolean;
  onSelect: (c: ScenarioChoiceId) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onSelect(choice)}
      className={`w-full text-left p-3 rounded border transition-colors ${
        selected
          ? 'bg-primary-container/30 border-primary'
          : 'bg-surface border-outline hover:border-outline-strong'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-title text-title-sm text-on-surface inline-flex items-center gap-1.5">
          {icon}
          {title}
        </span>
        <span className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm border ${badgeClass}`}>
          {badge}
        </span>
      </div>
      <p className="text-xs text-on-surface-muted mt-1">{description}</p>
    </button>
  );
}

function ScenarioOptions({
  currentChoice,
  loadingReplay,
  onSelect,
}: {
  currentChoice: ScenarioChoiceId;
  loadingReplay: boolean;
  onSelect: (choice: ScenarioChoiceId) => void;
}) {
  return (
    <div className="p-4 space-y-2.5">
      <ScenarioOptionCard
        choice="vijayawada-scripted"
        title="Scripted demo (Vijayawada)"
        badge="Simulated + 2024 Rain"
        badgeClass="bg-surface-elevated border-outline text-on-surface-muted"
        description="12 relief sites, 6 trucks, 3 Regional Suppliers, GGH Hospital scarcity headline, and 5 Budameru/Krishna flood shapes."
        selected={currentChoice === 'vijayawada-scripted'}
        disabled={loadingReplay}
        onSelect={onSelect}
      />
      <ScenarioOptionCard
        choice="nellore-2023-michaung"
        title="Replay: Nellore Cyclone Michaung (Dec 3-6, 2023)"
        badge="Real Data (Offline)"
        badgeClass="bg-success-container text-on-success-container border-success/40"
        icon={<Calendar className="w-3.5 h-3.5 text-primary" aria-hidden="true" />}
        description="Census 2011 mandal populations (Indukurpet, Kovur, Buchireddipalem, Kodavalur, Muthukur), Open-Meteo rainfall, GloFAS river discharge, and OSM Overpass hospitals. Fleet and supplier stock are Simulated."
        selected={currentChoice === 'nellore-2023-michaung'}
        disabled={loadingReplay}
        onSelect={onSelect}
      />
      <ScenarioOptionCard
        choice="live-andhra"
        title="Live: Current Hazards (Open-Meteo + GloFAS + GDACS)"
        badge="Live Feeds"
        badgeClass="bg-warning-container text-on-warning-container border-warning/40"
        icon={<Radio className="w-3.5 h-3.5 text-warning" aria-hidden="true" />}
        description="Live monitoring standby (0 simulated orders) using real-time Open-Meteo rain, GloFAS discharge, and GDACS alerts. Submit a field need or inject a flood to test dispatch."
        selected={currentChoice === 'live-andhra'}
        disabled={loadingReplay}
        onSelect={onSelect}
      />
    </div>
  );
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
        <ScenarioOptions
          currentChoice={currentChoice}
          loadingReplay={loadingReplay}
          onSelect={onSelect}
        />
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
