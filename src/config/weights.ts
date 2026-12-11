import type { SiteTier, SupplyItem } from '../types/domain';

export const LAMBDA = 60;

export const TIER_WEIGHTS: Record<SiteTier, number> = {
  Hospital: 1.0,
  Shelter: 0.7,
  Village: 0.5,
  Depot: 0.2,
};

export const VULNERABLE_MULTIPLIER = 1.2;

export const ITEM_CRITICALITY: Record<SiteTier, Record<SupplyItem, number>> = {
  Hospital: {
    Medkits: 1.0,
    Water: 0.9,
    Food: 0.75,
    Blankets: 0.6,
  },
  Shelter: {
    Water: 0.95,
    Medkits: 0.85,
    Food: 0.85,
    Blankets: 0.65,
  },
  Village: {
    Water: 0.9,
    Medkits: 0.8,
    Food: 0.8,
    Blankets: 0.55,
  },
  Depot: {
    Medkits: 0.4,
    Water: 0.4,
    Food: 0.35,
    Blankets: 0.3,
  },
};

export const CONFIDENCE_WEIGHTS = {
  margin: 0.15,
  hazardClearance: 0.36,
  dataFreshness: 0.35,
  stockCertainty: 0.14,
} as const;

export const MARGIN_NORMALIZATION_MIN = 2.0;
export const AUTONOMY_CONFIDENCE_THRESHOLD = 0.75;
export const HAZARD_CLEARANCE_METERS = 300;
export const TRANSFER_SHORTAGE_THRESHOLD = 20;
export const TRANSFER_SURPLUS_THRESHOLD = 100;
export const TRANSFER_MIN_KEEP = 60;
export const TRANSFER_BATCH_MAX = 40;
export const TRANSFER_MIN_SIM_TIME_SEC = 600;
export const LOADING_DURATION_SIM_SEC = 45;
export const URGENCY_MAX_WAIT_MIN = 120;
export const GPS_REPORT_INTERVAL_SIM_SEC = 30;
export const WEATHER_POLL_INTERVAL_SIM_SEC = 600; // 10 sim min
export const GPS_DROPOUT_DURATION_SIM_SEC = 600; // 10 sim min
export const COMMANDER_TIMEOUT_WALL_SEC = 20;
export const MULTI_STOP_MIN_UNITS = 20;
export const MAX_MULTI_STOP_EXTRA = 2;
export const FLOOD_POLYGON_MAX_RADIUS_KM = 1.6;
export const FEED_MAX_ENTRIES = 100;
export const DECISIONS_MAX_ENTRIES = 40;
