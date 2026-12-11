import { TIER_WEIGHTS } from '../../config/weights';
import type { ReliefOrder } from '../../types/domain';
import type {
  BenchmarkPolicy,
  MetricStats,
  PolicyBenchmarkSummary,
  SingleRunResult,
} from './types';

/** Summarizes numeric run values into mean, min, and max rounded to 1 decimal place. */
export function summarize(values: number[]): MetricStats {
  if (values.length === 0) return { mean: 0, min: 0, max: 0 };
  let sum = 0;
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    sum += v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return {
    mean: Number((sum / values.length).toFixed(1)),
    min: Number(min.toFixed(1)),
    max: Number(max.toFixed(1)),
  };
}

function updateHospitalWindow(
  o: ReliefOrder,
  win: { firstOrderAt: number | null; firstDeliveryAt: number | null }
): void {
  if (o.siteTier !== 'Hospital') return;
  if (win.firstOrderAt === null || o.createdAtSimSec < win.firstOrderAt) {
    win.firstOrderAt = o.createdAtSimSec;
  }
  if (
    o.deliveredAtSimSec !== null &&
    (win.firstDeliveryAt === null || o.deliveredAtSimSec < win.firstDeliveryAt)
  ) {
    win.firstDeliveryAt = o.deliveredAtSimSec;
  }
}

/** Computes all single-run benchmark metrics from final orders and dispatch counters. */
export function computeRunMetrics(
  orders: ReliefOrder[],
  totalReplans: number,
  wastedTrips: number,
  floodDelayMinutes: number,
  trucksCaughtInFlood: number,
  autonomousDispatches: number,
  totalDispatches: number
): SingleRunResult {
  let weightedDelivered = 0;
  let weightedTotal = 0;
  let fulfilledCount = 0;
  const hospitalWindow = {
    firstOrderAt: null as number | null,
    firstDeliveryAt: null as number | null,
  };
  const deliveryDurationsMin: number[] = [];

  for (const o of orders) {
    if (o.orderKind === 'supplier_transfer') continue;
    const w = TIER_WEIGHTS[o.siteTier];
    weightedDelivered += Math.min(o.fulfilledQuantity, o.quantity) * w;
    weightedTotal += o.quantity * w;
    if (o.status === 'delivered') fulfilledCount += 1;
    updateHospitalWindow(o, hospitalWindow);
    if (o.deliveredAtSimSec !== null) {
      deliveryDurationsMin.push((o.deliveredAtSimSec - o.createdAtSimSec) / 60);
    }
  }
  const siteOrderCount = orders.filter((o) => o.orderKind !== 'supplier_transfer').length;

  return {
    priorityWeightedDeliveredPct:
      weightedTotal > 0 ? Number(((weightedDelivered / weightedTotal) * 100).toFixed(1)) : 0,
    requestsFulfilledPct:
      siteOrderCount > 0 ? Number(((fulfilledCount / siteOrderCount) * 100).toFixed(1)) : 0,
    hospitalTimeToFirstAidMin:
      hospitalWindow.firstOrderAt !== null && hospitalWindow.firstDeliveryAt !== null
        ? Number(((hospitalWindow.firstDeliveryAt - hospitalWindow.firstOrderAt) / 60).toFixed(1))
        : 90.0,
    avgDeliveryTimeMin:
      deliveryDurationsMin.length > 0
        ? Number(
            (deliveryDurationsMin.reduce((a, b) => a + b, 0) / deliveryDurationsMin.length).toFixed(
              1
            )
          )
        : 90.0,
    totalReplans,
    wastedTrips,
    floodDelayMinutes: Number(floodDelayMinutes.toFixed(1)),
    trucksCaughtInFlood,
    autonomyPct:
      totalDispatches > 0
        ? Number(((autonomousDispatches / totalDispatches) * 100).toFixed(1))
        : 100,
  };
}

/** Aggregates a list of SingleRunResult entries into a PolicyBenchmarkSummary. */
export function buildPolicySummary(
  policy: BenchmarkPolicy,
  label: string,
  runs: SingleRunResult[],
  includeAutonomy: boolean
): PolicyBenchmarkSummary {
  return {
    policy,
    label,
    priorityWeightedDeliveredPct: summarize(runs.map((r) => r.priorityWeightedDeliveredPct)),
    requestsFulfilledPct: summarize(runs.map((r) => r.requestsFulfilledPct)),
    hospitalTimeToFirstAidMin: summarize(runs.map((r) => r.hospitalTimeToFirstAidMin)),
    avgDeliveryTimeMin: summarize(runs.map((r) => r.avgDeliveryTimeMin)),
    totalReplans: summarize(runs.map((r) => r.totalReplans)),
    wastedTrips: summarize(runs.map((r) => r.wastedTrips)),
    floodDelayMinutes: summarize(runs.map((r) => r.floodDelayMinutes)),
    trucksCaughtInFlood: summarize(runs.map((r) => r.trucksCaughtInFlood)),
    autonomyPct: includeAutonomy ? summarize(runs.map((r) => r.autonomyPct)) : null,
    runAutonomies: includeAutonomy ? runs.map((r) => r.autonomyPct) : [],
  };
}
