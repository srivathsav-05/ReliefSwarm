import type { SupplyItem } from '../types/domain';

// Per-person daily relief planning constants.
// Water: 3 L/person/day minimum survival drinking water norm
//   (Sphere Handbook / NDMA National Disaster Management Guidelines).
// Food: 2 meal ration packs/person/day (NDMA emergency dry/cooked ration norm).
// Medkits: 0.05 kits/person (simulated acute trauma and waterborne triage ratio).
// Blankets: 0.5 blankets/person (simulated shelter bedding norm, 1 per 2 persons).
export const PER_PERSON_DAILY_NEED: Record<SupplyItem, number> = {
  Water: 3,
  Food: 2,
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
