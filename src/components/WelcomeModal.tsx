import { ChevronLeft, ChevronRight, PlayCircle, ShieldCheck } from 'lucide-react';
import { useState } from 'react';

interface WelcomeModalProps {
  open: boolean;
  onExploreManually: () => void;
  onStartGuidedDemo: () => void;
}

interface WelcomeStep {
  title: string;
  body: string;
  goldSuffix?: string;
  note?: string;
}

const WELCOME_STEPS: readonly WelcomeStep[] = [
  {
    title: '1. 4-Agent Negotiation',
    body: 'Press Start in the top bar to watch Weather, Supply & Triage, Route Safety, and Dispatcher coordinate relief orders live on the Negotiation Feed. Every dispatch records its confidence score and agent thread.',
  },
  {
    title: '2. Flood Rerouting & Human Gate',
    body: 'Click Inject Flood or GPS Dropout in the top bar to watch AI agents reroute trucks away from active flood zones. Low-confidence or high-risk dispatches pause for the Human Commander with a 20-second safety timer.',
  },
  {
    title: '3. Two Disaster Scenarios + Live Monitor',
    body: 'Switch in the top bar between Vijayawada (2024 flood archive), Nellore Cyclone Michaung (2023 Replay with Census 2011 and GloFAS data), and Live: Andhra Hazards ',
    goldSuffix: '(real-time Open-Meteo, GloFAS, and GDACS feeds).',
    note: 'Note: the current operating area is focused on Andhra Pradesh in Live mode, and the two disaster simulations cover Vijayawada and Nellore.',
  },
  {
    title: '4. Voice/Photo Intake & Benchmark',
    body: 'Send requests using text, voice, or a road flood photo. Open the Benchmark tab to see how ReliefSwarm routes around flooded roads and delivers faster than normal dispatch.',
  },
];

function WelcomeModalFooter({
  isFirst,
  isLast,
  onBack,
  onNext,
  onExploreManually,
  onStartGuidedDemo,
}: {
  isFirst: boolean;
  isLast: boolean;
  onBack: () => void;
  onNext: () => void;
  onExploreManually: () => void;
  onStartGuidedDemo: () => void;
}) {
  return (
    <div className="px-4 py-3 border-t border-outline bg-surface flex items-center justify-between gap-2">
      <button
        type="button"
        disabled={isFirst}
        onClick={onBack}
        className="inline-flex items-center gap-1 h-8 px-3 rounded border border-outline text-label-md font-label text-on-surface-muted hover:text-on-surface disabled:opacity-40"
      >
        <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Back</span>
      </button>

      {!isLast ? (
        <button
          type="button"
          onClick={onNext}
          className="inline-flex items-center gap-1 h-8 px-4 rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onExploreManually}
            className="h-8 px-3 rounded border border-outline text-label-md font-label text-on-surface hover:border-primary"
          >
            Explore Manually
          </button>
          <button
            type="button"
            onClick={onStartGuidedDemo}
            className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded bg-primary text-on-primary font-label text-label-md hover:opacity-90"
          >
            <PlayCircle className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Start Guided Demo</span>
          </button>
        </div>
      )}
    </div>
  );
}

export function WelcomeModal({ open, onExploreManually, onStartGuidedDemo }: WelcomeModalProps) {
  const [stepIdx, setStepIdx] = useState(0);
  if (!open) return null;

  const step = WELCOME_STEPS[stepIdx];
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-modal-title"
      className="fixed inset-0 z-[1300] bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg rounded-md bg-surface-panel border border-outline shadow-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-outline flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
            <h2 id="welcome-modal-title" className="font-title text-title-md text-on-surface">
              Welcome to ReliefSwarm
            </h2>
          </div>
          <span className="font-mono text-[11px] px-2 py-0.5 rounded-sm bg-surface border border-outline text-on-surface-muted">
            Step {stepIdx + 1} of {WELCOME_STEPS.length}
          </span>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-on-surface-muted">
            4 collaborative coordination agents, deterministic safety routing, and Gemini multimodal
            intake.
          </p>
          <div className="rounded bg-surface border border-outline p-3 space-y-1.5">
            <h3 className="font-title text-title-sm text-primary">{step.title}</h3>
            <p className="text-body-sm text-on-surface leading-relaxed">
              {step.body}
              {step.goldSuffix && (
                <span className="text-warning font-medium">{step.goldSuffix}</span>
              )}
            </p>
            {step.note && (
              <p className="text-body-sm text-danger font-medium leading-relaxed">{step.note}</p>
            )}
          </div>
          <div className="flex items-center gap-1.5" aria-hidden="true">
            {WELCOME_STEPS.map((item, idx) => (
              <span
                key={item.title}
                className={`h-1 flex-1 rounded-full ${
                  idx <= stepIdx ? 'bg-primary' : 'bg-surface border border-outline'
                }`}
              />
            ))}
          </div>
        </div>

        <WelcomeModalFooter
          isFirst={stepIdx === 0}
          isLast={stepIdx === WELCOME_STEPS.length - 1}
          onBack={() => setStepIdx((i) => Math.max(0, i - 1))}
          onNext={() => setStepIdx((i) => Math.min(WELCOME_STEPS.length - 1, i + 1))}
          onExploreManually={onExploreManually}
          onStartGuidedDemo={onStartGuidedDemo}
        />
      </div>
    </div>
  );
}
