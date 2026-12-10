export type BenchmarkPolicy = 'normal_dispatch' | 'greedy_priority' | 'relief_swarm';

export interface MetricStats {
  mean: number;
  min: number;
  max: number;
}

export interface PolicyBenchmarkSummary {
  policy: BenchmarkPolicy;
  label: string;
  priorityWeightedDeliveredPct: MetricStats;
  requestsFulfilledPct: MetricStats;
  hospitalTimeToFirstAidMin: MetricStats;
  avgDeliveryTimeMin: MetricStats;
  totalReplans: MetricStats;
  wastedTrips: MetricStats;
  floodDelayMinutes: MetricStats;
  trucksCaughtInFlood: MetricStats;
  autonomyPct: MetricStats | null;
  runAutonomies: number[];
}

export interface SingleRunResult {
  priorityWeightedDeliveredPct: number;
  requestsFulfilledPct: number;
  hospitalTimeToFirstAidMin: number;
  avgDeliveryTimeMin: number;
  totalReplans: number;
  wastedTrips: number;
  floodDelayMinutes: number;
  trucksCaughtInFlood: number;
  autonomyPct: number;
}

export interface BenchmarkReport {
  runCount: number;
  generatedAt: string;
  headline: {
    normal: SingleRunResult;
    greedy: SingleRunResult;
    reliefSwarm: SingleRunResult;
  };
  summaries: PolicyBenchmarkSummary[];
}
