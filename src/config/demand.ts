import type { SupplyItem } from '../types/domain';

// Planning assumptions (simulated scenario constants, not external agency live data):
// - Water: 1 unit = 20 L can; per-person daily need = 0.15 can (3 L/person/day)
// - Food: 1 unit = 1 family ration kit (5 people, 1 day); per-person daily need = 0.2 kit
// - Medkits: 1 unit = 1 kit; per-person need = 0.05 kit
// - Blankets: 1 unit = 1 blanket; per-person need = 0.5 blanket

export const UNIT_DEFINITIONS: Record<SupplyItem, { label: string; detail: string }> = {
  Water: { label: '20 L can', detail: '0.15 can/person/day (3 L, planning assumption)' },
  Food: {
    label: 'family ration kit',
    detail: '0.2 kit/person/day (5 people, 1 day, planning assumption)',
  },
  Medkits: { label: '1 kit', detail: '0.05 kit/person (planning assumption)' },
  Blankets: { label: '1 blanket', detail: '0.5 blanket/person (planning assumption)' },
};

export const PER_PERSON_DAILY_NEED: Record<SupplyItem, number> = {
  Water: 0.15,
  Food: 0.2,
  Medkits: 0.05,
  Blankets: 0.5,
};

export const URGENT_DEMAND_MULTIPLIER = 1.5;

export function computeDemandQuantity(
  item: SupplyItem,
  peopleCount: number,
  urgent: boolean
): number {
  const safePeople = Math.max(1, Math.round(peopleCount));
  const raw = safePeople * PER_PERSON_DAILY_NEED[item] * (urgent ? URGENT_DEMAND_MULTIPLIER : 1);
  return Math.max(1, Math.round(raw));
}

// Phase 4 rainfall & GloFAS river discharge exposure thresholds (planning assumptions, labeled "estimate")
export const EXPOSURE_THRESHOLDS = {
  rain24hLowMm: 50,
  rain24hModMm: 120,
  rain24hHighMm: 200,
  dischargeFloodM3s: 5.0,
  dischargeSevereM3s: 8.0,
  shares: {
    baseline: 0.02,
    low: 0.06,
    moderate: 0.12,
    high: 0.18,
    dischargeBoost: 0.04,
  },
} as const;

export interface ExposureEstimate {
  exposedPopulation: number;
  exposedShare: number;
  severity: number;
  label: 'estimate';
}

export function computeExposedPopulationEstimate(
  population: number,
  rain24hMm: number,
  dischargeM3s: number
): ExposureEstimate {
  let share: number = EXPOSURE_THRESHOLDS.shares.baseline;
  if (rain24hMm >= EXPOSURE_THRESHOLDS.rain24hHighMm) {
    share = EXPOSURE_THRESHOLDS.shares.high;
  } else if (rain24hMm >= EXPOSURE_THRESHOLDS.rain24hModMm) {
    share = EXPOSURE_THRESHOLDS.shares.moderate;
  } else if (rain24hMm >= EXPOSURE_THRESHOLDS.rain24hLowMm) {
    share = EXPOSURE_THRESHOLDS.shares.low;
  }

  if (dischargeM3s >= EXPOSURE_THRESHOLDS.dischargeFloodM3s) {
    share += EXPOSURE_THRESHOLDS.shares.dischargeBoost;
  }

  const exposedShare = Number(Math.min(0.35, share).toFixed(2));
  const exposedPopulation = Math.max(1, Math.round(population * exposedShare));
  const dischargeFactor =
    dischargeM3s >= EXPOSURE_THRESHOLDS.dischargeSevereM3s
      ? 0.25
      : dischargeM3s >= EXPOSURE_THRESHOLDS.dischargeFloodM3s
        ? 0.15
        : 0;
  const rainFactor =
    rain24hMm >= EXPOSURE_THRESHOLDS.rain24hHighMm
      ? 0.25
      : rain24hMm >= EXPOSURE_THRESHOLDS.rain24hModMm
        ? 0.15
        : 0.05;
  const severity = Number((1 + dischargeFactor + rainFactor).toFixed(2));

  return {
    exposedPopulation,
    exposedShare,
    severity,
    label: 'estimate',
  };
}

// Computes operational relief units for a mandal/site from exposedPopulation and severity (capped for single-wave dispatch scale)
export function computeMandalWaveNeedUnits(
  exposedPopulation: number,
  item: SupplyItem,
  severity: number
): number {
  const rawDaily = exposedPopulation * PER_PERSON_DAILY_NEED[item] * severity;
  // Scale to 10% initial emergency staging wave so multi-truck fleet & scarce supplier stock match real operational waves
  return Math.max(25, Math.min(240, Math.round((rawDaily * 0.1) / 5) * 5));
}
