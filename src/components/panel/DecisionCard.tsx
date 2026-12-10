import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import type { DecisionCard as DecisionCardModel } from '../../types/domain';

interface DecisionCardProps {
  decisions: DecisionCardModel[];
}

export function DecisionCard({ decisions }: DecisionCardProps) {
  const [decisionIdx, setDecisionIdx] = useState(0);
  const safeDecisionIdx = Math.min(decisionIdx, Math.max(0, decisions.length - 1));
  const currentDecision = decisions[safeDecisionIdx] ?? null;

  return (
    <section className="rounded bg-surface border border-outline p-grid-2 space-y-grid-1">
      <div className="flex items-center justify-between">
        <span className="font-label text-section-label uppercase text-on-surface-muted">
          Decision Card
        </span>
        {decisions.length > 0 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={safeDecisionIdx >= decisions.length - 1}
              onClick={() => setDecisionIdx((v) => v + 1)}
              className="p-0.5 rounded bg-surface-panel border border-outline text-on-surface-muted hover:text-on-surface disabled:opacity-40"
              aria-label="Older decision"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="font-mono text-mono-sm text-on-surface-muted">
              {safeDecisionIdx + 1}/{decisions.length}
            </span>
            <button
              type="button"
              disabled={safeDecisionIdx <= 0}
              onClick={() => setDecisionIdx((v) => Math.max(0, v - 1))}
              className="p-0.5 rounded bg-surface-panel border border-outline text-on-surface-muted hover:text-on-surface disabled:opacity-40"
              aria-label="Newer decision"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {!currentDecision ? (
        <p className="text-body-sm text-on-surface-muted">
          No dispatches yet. Press Start to stream relief requests and compute assignments.
        </p>
      ) : (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="font-title text-title-sm text-on-surface">
                {currentDecision.truckName} to {currentDecision.chosen.siteName}
              </div>
              <div className="text-body-sm text-primary">
                {currentDecision.chosen.quantity} {currentDecision.chosen.item} from{' '}
                {currentDecision.chosen.supplierName}
              </div>
            </div>
            <span
              className={`font-mono text-mono-sm px-1.5 py-0.5 rounded-sm shrink-0 ${
                currentDecision.autonomous
                  ? 'bg-success-container text-on-success-container'
                  : 'bg-warning-container text-on-warning-container'
              }`}
            >
              Conf {currentDecision.confidence.total.toFixed(2)}
            </span>
          </div>

          <p className="text-body-sm text-on-surface bg-surface-elevated border border-outline rounded-sm p-2">
            {currentDecision.whyText}
          </p>

          {currentDecision.additionalStops.length > 0 && (
            <div className="text-[11px] font-mono text-primary">
              Multi-stop additions:{' '}
              {currentDecision.additionalStops
                .map((s) => `${s.siteName} (${s.quantity} ${s.item}, +${s.etaMinutes}m)`)
                .join('; ')}
            </div>
          )}

          <div className="grid grid-cols-4 gap-1 text-[10px] font-mono">
            <div className="bg-surface-panel rounded-sm p-1 border border-outline">
              <div className="text-on-surface-muted">Margin</div>
              <div className="text-on-surface">{currentDecision.confidence.margin.toFixed(2)}</div>
            </div>
            <div className="bg-surface-panel rounded-sm p-1 border border-outline">
              <div className="text-on-surface-muted">Hazard</div>
              <div className="text-on-surface">
                {currentDecision.confidence.hazardClearance.toFixed(2)}
              </div>
            </div>
            <div className="bg-surface-panel rounded-sm p-1 border border-outline">
              <div className="text-on-surface-muted">Fresh</div>
              <div className="text-on-surface">
                {currentDecision.confidence.dataFreshness.toFixed(2)}
              </div>
            </div>
            <div className="bg-surface-panel rounded-sm p-1 border border-outline">
              <div className="text-on-surface-muted">Stock</div>
              <div className="text-on-surface">
                {currentDecision.confidence.stockCertainty.toFixed(2)}
              </div>
            </div>
          </div>

          {currentDecision.alternatives.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-outline">
              <div className="font-label text-[10px] uppercase text-on-surface-muted">
                Rejected Alternatives
              </div>
              {currentDecision.alternatives.map((alt) => (
                <div
                  key={`${alt.orderId}_${alt.supplierId}`}
                  className="flex items-center justify-between text-[11px] font-mono text-on-surface-muted bg-surface-panel px-2 py-1 rounded-sm border border-outline"
                >
                  <span className="truncate pr-2">
                    {alt.siteName} ({alt.siteTier})
                  </span>
                  <span className="shrink-0">
                    ETA {alt.etaMinutes}m | val {alt.siteValue.toFixed(2)} | cost{' '}
                    {alt.cost.toFixed(1)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {currentDecision.negotiationThread && currentDecision.negotiationThread.length > 0 && (
            <div className="space-y-1 pt-1 border-t border-outline">
              <div className="font-label text-[10px] uppercase text-on-surface-muted">
                Negotiation Thread
              </div>
              <ul className="space-y-0.5 text-[10px] font-mono">
                {currentDecision.negotiationThread.map((msg, idx) => (
                  <li
                    key={`${msg.role}_${msg.kind}_${idx}`}
                    className="bg-surface-panel px-1.5 py-0.5 rounded-sm border border-outline/70 text-on-surface-muted"
                  >
                    <span className="text-primary">{msg.label}</span> [{msg.kind}]: {msg.summary}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
