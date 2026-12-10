import type { BenchmarkReport } from '../../engine/benchmark';
import { formatStat } from './types';

interface BenchmarkTabProps {
  benchmarkReport: BenchmarkReport | null;
  benchmarkRunning: boolean;
  benchmarkProgress: { completed: number; total: number } | null;
  onRunBenchmark: () => void;
}

interface SummaryRowDef {
  label: string;
  render: (s: BenchmarkReport['summaries'][number]) => string;
  highlightAutonomy?: boolean;
}

const SUMMARY_ROWS: SummaryRowDef[] = [
  { label: 'Priority need %', render: (s) => formatStat(s.priorityWeightedDeliveredPct, '%') },
  { label: 'Requests done %', render: (s) => formatStat(s.requestsFulfilledPct, '%') },
  { label: 'Hospital 1st aid', render: (s) => formatStat(s.hospitalTimeToFirstAidMin, 'm') },
  { label: 'Avg delivery', render: (s) => formatStat(s.avgDeliveryTimeMin, 'm') },
  { label: 'Total replans', render: (s) => formatStat(s.totalReplans) },
  { label: 'Wasted trips', render: (s) => formatStat(s.wastedTrips) },
  { label: 'Flood delay min', render: (s) => formatStat(s.floodDelayMinutes, 'm') },
  { label: 'Caught in flood', render: (s) => formatStat(s.trucksCaughtInFlood) },
  {
    label: 'Autonomy %',
    render: (s) => (s.autonomyPct ? formatStat(s.autonomyPct, '%') : 'N/A (rule)'),
    highlightAutonomy: true,
  },
];

function BenchmarkSummaryTable({ benchmarkReport }: { benchmarkReport: BenchmarkReport }) {
  const { summaries } = benchmarkReport;
  return (
    <div className="rounded bg-surface border border-outline p-grid-1 overflow-x-auto">
      <div className="font-label text-section-label uppercase text-on-surface-muted px-1 py-1">
        30 Seeded Variations: Mean (Min-Max)
      </div>
      <table className="w-full text-[11px] font-mono border-collapse">
        <caption className="sr-only">
          Benchmark over 30 seeded runs: mean and range per metric for each policy
        </caption>
        <thead>
          <tr className="border-b border-outline text-on-surface-muted text-left">
            <th scope="col" className="py-1.5 px-1">
              Metric
            </th>
            {summaries.map((s) => (
              <th scope="col" key={s.policy} className="py-1.5 px-1">
                {s.policy === 'relief_swarm'
                  ? 'ReliefSwarm'
                  : s.policy === 'greedy_priority'
                    ? 'Greedy Priority'
                    : 'Normal Dispatch'}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-outline">
          {SUMMARY_ROWS.map((row) => (
            <tr key={row.label}>
              <td className="py-1.5 px-1 text-on-surface-muted">{row.label}</td>
              {summaries.map((s) => {
                const highlight =
                  row.highlightAutonomy && s.autonomyPct && s.autonomyPct.mean >= 80;
                return (
                  <td
                    key={s.policy}
                    className={`py-1.5 px-1 ${highlight ? 'text-success font-semibold' : 'text-on-surface'}`}
                  >
                    {row.render(s)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BenchmarkHeadlineTable({ benchmarkReport }: { benchmarkReport: BenchmarkReport }) {
  const { normal, greedy, reliefSwarm } = benchmarkReport.headline;
  return (
    <div className="rounded bg-surface border border-outline p-grid-1 overflow-x-auto">
      <div className="font-label text-section-label uppercase text-on-surface-muted px-1 py-1">
        Scripted Demo Scenario (Headline + Demo Flood)
      </div>
      <table className="w-full text-[11px] font-mono border-collapse">
        <caption className="sr-only">Results for the scripted demo scenario</caption>
        <thead>
          <tr className="border-b border-outline text-on-surface-muted text-left">
            <th scope="col" className="py-1 px-1">
              Policy
            </th>
            <th scope="col" className="py-1 px-1">
              Priority %
            </th>
            <th scope="col" className="py-1 px-1">
              Replans
            </th>
            <th scope="col" className="py-1 px-1">
              Delay
            </th>
            <th scope="col" className="py-1 px-1">
              Caught
            </th>
            <th scope="col" className="py-1 px-1">
              Auto %
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-outline">
          <tr>
            <td className="py-1 px-1 text-on-surface-muted">Normal Dispatch</td>
            <td className="py-1 px-1">{normal.priorityWeightedDeliveredPct}%</td>
            <td className="py-1 px-1">{normal.totalReplans}</td>
            <td className="py-1 px-1">{normal.floodDelayMinutes}m</td>
            <td className="py-1 px-1">{normal.trucksCaughtInFlood}</td>
            <td className="py-1 px-1">N/A</td>
          </tr>
          <tr>
            <td className="py-1 px-1 text-on-surface-muted">Greedy Priority</td>
            <td className="py-1 px-1">{greedy.priorityWeightedDeliveredPct}%</td>
            <td className="py-1 px-1">{greedy.totalReplans}</td>
            <td className="py-1 px-1">{greedy.floodDelayMinutes}m</td>
            <td className="py-1 px-1">{greedy.trucksCaughtInFlood}</td>
            <td className="py-1 px-1">N/A</td>
          </tr>
          <tr className="text-primary">
            <td className="py-1 px-1 font-semibold">ReliefSwarm</td>
            <td className="py-1 px-1">{reliefSwarm.priorityWeightedDeliveredPct}%</td>
            <td className="py-1 px-1">{reliefSwarm.totalReplans}</td>
            <td className="py-1 px-1">{reliefSwarm.floodDelayMinutes}m</td>
            <td className="py-1 px-1">{reliefSwarm.trucksCaughtInFlood}</td>
            <td className="py-1 px-1">{reliefSwarm.autonomyPct}%</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function BenchmarkTab({
  benchmarkReport,
  benchmarkRunning,
  benchmarkProgress,
  onRunBenchmark,
}: BenchmarkTabProps) {
  const pct = benchmarkProgress
    ? Math.round((benchmarkProgress.completed / Math.max(1, benchmarkProgress.total)) * 100)
    : 0;
  return (
    <section className="space-y-grid-2">
      <div className="rounded bg-surface border border-outline p-grid-2 flex items-center justify-between gap-2">
        <div>
          <div className="font-title text-title-sm text-on-surface">
            Benchmark Scoreboard (30 Seeded Runs)
          </div>
          <div className="text-[11px] text-on-surface-muted">
            Same scenarios, same cached ORS routes. Mean and min-max range shown.
          </div>
        </div>
        <button
          type="button"
          disabled={benchmarkRunning}
          onClick={onRunBenchmark}
          className="h-8 px-2.5 rounded bg-primary text-on-primary font-label text-label-sm disabled:opacity-45 shrink-0"
        >
          {benchmarkRunning && benchmarkProgress
            ? `Run ${benchmarkProgress.completed}/${benchmarkProgress.total}`
            : benchmarkRunning
              ? 'Running...'
              : benchmarkReport
                ? 'Re-run'
                : 'Run Benchmark'}
        </button>
      </div>

      {benchmarkRunning && benchmarkProgress && (
        <div className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
          <div className="flex items-center justify-between font-mono text-mono-sm">
            <span className="text-primary">
              Running benchmark in Web Worker: Run {benchmarkProgress.completed}/
              {benchmarkProgress.total}
            </span>
            <span className="text-on-surface-muted">{pct}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-surface-panel overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-150"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      )}

      {!benchmarkReport ? (
        <div className="rounded bg-surface border border-outline p-grid-2 text-body-sm text-on-surface-muted">
          Run the benchmark to see results
        </div>
      ) : (
        <>
          <BenchmarkSummaryTable benchmarkReport={benchmarkReport} />
          <BenchmarkHeadlineTable benchmarkReport={benchmarkReport} />
        </>
      )}
    </section>
  );
}
