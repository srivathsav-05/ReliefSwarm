import type { BenchmarkReport } from '../../engine/benchmark';
import { formatStat } from './types';

interface BenchmarkTabProps {
  benchmarkReport: BenchmarkReport | null;
  benchmarkRunning: boolean;
  benchmarkProgress: { completed: number; total: number } | null;
  onRunBenchmark: () => void;
}

export function BenchmarkTab({
  benchmarkReport,
  benchmarkRunning,
  benchmarkProgress,
  onRunBenchmark,
}: BenchmarkTabProps) {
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
            <span className="text-on-surface-muted">
              {Math.round(
                (benchmarkProgress.completed / Math.max(1, benchmarkProgress.total)) * 100
              )}
              %
            </span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-surface-panel overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-150"
              style={{
                width: `${Math.round(
                  (benchmarkProgress.completed / Math.max(1, benchmarkProgress.total)) * 100
                )}%`,
              }}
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
                  {benchmarkReport.summaries.map((s) => (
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
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Priority need %</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.priorityWeightedDeliveredPct, '%')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Requests done %</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.requestsFulfilledPct, '%')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Hospital 1st aid</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.hospitalTimeToFirstAidMin, 'm')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Avg delivery</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.avgDeliveryTimeMin, 'm')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Total replans</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.totalReplans)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Wasted trips</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.wastedTrips)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Flood delay min</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.floodDelayMinutes, 'm')}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Caught in flood</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                      {formatStat(s.trucksCaughtInFlood)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-1.5 px-1 text-on-surface-muted">Autonomy %</td>
                  {benchmarkReport.summaries.map((s) => (
                    <td
                      key={s.policy}
                      className={`py-1.5 px-1 ${
                        s.autonomyPct && s.autonomyPct.mean >= 80
                          ? 'text-success font-semibold'
                          : 'text-on-surface'
                      }`}
                    >
                      {s.autonomyPct ? formatStat(s.autonomyPct, '%') : 'N/A (rule)'}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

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
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.normal.priorityWeightedDeliveredPct}%
                  </td>
                  <td className="py-1 px-1">{benchmarkReport.headline.normal.totalReplans}</td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.normal.floodDelayMinutes}m
                  </td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.normal.trucksCaughtInFlood}
                  </td>
                  <td className="py-1 px-1">N/A</td>
                </tr>
                <tr>
                  <td className="py-1 px-1 text-on-surface-muted">Greedy Priority</td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.greedy.priorityWeightedDeliveredPct}%
                  </td>
                  <td className="py-1 px-1">{benchmarkReport.headline.greedy.totalReplans}</td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.greedy.floodDelayMinutes}m
                  </td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.greedy.trucksCaughtInFlood}
                  </td>
                  <td className="py-1 px-1">N/A</td>
                </tr>
                <tr className="text-primary">
                  <td className="py-1 px-1 font-semibold">ReliefSwarm</td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.reliefSwarm.priorityWeightedDeliveredPct}%
                  </td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.reliefSwarm.totalReplans}
                  </td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.reliefSwarm.floodDelayMinutes}m
                  </td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.reliefSwarm.trucksCaughtInFlood}
                  </td>
                  <td className="py-1 px-1">
                    {benchmarkReport.headline.reliefSwarm.autonomyPct}%
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
