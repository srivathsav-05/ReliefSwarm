import {
  CONFIDENCE_WEIGHTS,
  ITEM_CRITICALITY,
  LAMBDA,
  MARGIN_NORMALIZATION_MIN,
  TIER_WEIGHTS,
  URGENCY_MAX_WAIT_MIN,
  VULNERABLE_MULTIPLIER,
} from '../config/weights';
import type { ConfidenceBreakdown, SiteTier, SupplyItem } from '../types/domain';

/** Clamps a numeric value into [0, 1]. */
export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Computes time-based urgency in [0.5, 1.0] over URGENCY_MAX_WAIT_MIN. */
export function computeUrgency(waitingMinutes: number): number {
  const normalizedWait = clamp01(Math.max(0, waitingMinutes) / URGENCY_MAX_WAIT_MIN);
  return 0.5 + 0.5 * normalizedWait;
}

/** Computes priority weight siteValue in [0, 1] without fill-ratio penalty. */
export function computeSiteValue(
  tier: SiteTier,
  vulnerable: boolean,
  item: SupplyItem,
  waitingMinutes: number,
  severity = 1.0
): number {
  const tierWeight = TIER_WEIGHTS[tier];
  const urgency = clamp01(computeUrgency(waitingMinutes) * Math.max(1, severity));
  const vulnerableMultiplier = vulnerable ? VULNERABLE_MULTIPLIER : 1.0;
  const itemCriticality = ITEM_CRITICALITY[tier][item];

  // Never multiply by deliverableQty / neededQty: large-need hospitals must not be penalized.
  return clamp01(tierWeight * urgency * vulnerableMultiplier * itemCriticality);
}

/** Computes deterministic trip cost: ETA + riskPenalty - LAMBDA * siteValue. */
export function computeTripCost(
  etaMinutes: number,
  riskPenaltyMinutes: number,
  siteValue: number
): number {
  return etaMinutes + riskPenaltyMinutes - LAMBDA * siteValue;
}

/** Computes telemetry freshness in [0, 1] from weather poll and truck GPS ages. */
export function computeDataFreshness(
  simTimeSec: number,
  lastWeatherPollSimSec: number,
  lastGpsReportSimSec: number
): number {
  const weatherAgeMin = Math.max(0, (simTimeSec - lastWeatherPollSimSec) / 60);
  const gpsAgeMin = Math.max(0, (simTimeSec - lastGpsReportSimSec) / 60);
  const weatherFreshness = Math.max(0, 1 - weatherAgeMin / 60);
  const gpsFreshness = Math.max(0, 1 - gpsAgeMin / 60);
  return Number(Math.min(weatherFreshness, gpsFreshness).toFixed(3));
}

/** Computes weighted dispatch confidence breakdown in [0, 1]. */
export function computeConfidence(params: {
  bestCost: number;
  secondBestCost: number | null;
  hazardClearance: number;
  dataFreshness: number;
  stockCertainty: number;
}): ConfidenceBreakdown {
  const { bestCost, secondBestCost, hazardClearance, dataFreshness, stockCertainty } = params;

  // Normalized margin between best and second-best option cost using MARGIN_NORMALIZATION_MIN.
  // If no competing option exists, margin is 1.0 (uncontested).
  const margin =
    secondBestCost === null ? 1.0 : clamp01((secondBestCost - bestCost) / MARGIN_NORMALIZATION_MIN);

  const total = clamp01(
    CONFIDENCE_WEIGHTS.margin * margin +
      CONFIDENCE_WEIGHTS.hazardClearance * clamp01(hazardClearance) +
      CONFIDENCE_WEIGHTS.dataFreshness * clamp01(dataFreshness) +
      CONFIDENCE_WEIGHTS.stockCertainty * clamp01(stockCertainty)
  );

  return {
    total,
    margin,
    hazardClearance: clamp01(hazardClearance),
    dataFreshness: clamp01(dataFreshness),
    stockCertainty: clamp01(stockCertainty),
  };
}
