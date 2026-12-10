import type { SupplyItem } from '../types/domain';

// Planning assumptions (simulated scenario constants, not external agency live data):
// - Water: 1 unit = 20 L can; per-person daily need = 0.15 can (3 L/person/day)
// - Food: 1 unit = 1 family ration kit (5 people, 1 day); per-person daily need = 0.2 kit
// - Medkits: 1 unit = 1 kit; per-person need = 0.05 kit
// - Blankets: 1 unit = 1 blanket; per-person need = 0.5 blanket

export const UNIT_DEFINITIONS: Record<SupplyItem, { label: string; detail: string }> = {
  Water: { label: '20 L can', detail: '0.15 can/person/day (3 L, planning assumption)' },
  Food: { label: 'family ration kit', detail: '0.2 kit/person/day (5 people, 1 day, planning assumption)' },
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
