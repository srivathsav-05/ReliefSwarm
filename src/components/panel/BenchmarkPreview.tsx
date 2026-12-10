import type { BenchmarkReport } from '../../engine/benchmark';
import type { PanelTab } from './types';

interface BenchmarkPreviewProps {
  benchmarkReport: BenchmarkReport | null;
  onTabChange: (tab: PanelTab) => void;
}

export function BenchmarkPreview({ benchmarkReport, onTabChange }: BenchmarkPreviewProps) {
  return (
    <section className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="font-label text-section-label uppercase text-on-surface-muted">
          Benchmark Scoreboard
        </span>
        {benchmarkReport && (
          <button
            type="button"
            onClick={() => onTabChange('benchmark')}
            className="font-mono text-[11px] text-primary hover:underline"
          >
            View full table
          </button>
        )}
      </div>
      {!benchmarkReport ? (
        <p className="text-body-sm text-on-surface-muted">Run the benchmark to see results</p>
      ) : (
        <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono">
          {benchmarkReport.summaries.map((s) => (
            <div key={s.policy} className="rounded-sm bg-surface-panel border border-outline p-1.5">
              <div className="text-on-surface-muted truncate">{s.label}</div>
              <div className="text-on-surface font-semibold">
                {s.priorityWeightedDeliveredPct.mean}% need
              </div>
              <div className="text-[10px] text-primary">
                {s.autonomyPct ? `${s.autonomyPct.mean}% auto` : `${s.wastedTrips.mean} wasted`}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
