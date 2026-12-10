import { describe, expect, it } from 'vitest';
import { computeDemandQuantity } from '../../config/demand';
import { INITIAL_SITES } from '../../data/vijayawada';
import { clampFloodPolygon } from '../floodReroute';
import {
  matchKnownSite,
  parseOrderDeterministic,
  validateGeminiIntakePayload,
  validateWhySentence,
} from '../geminiClient';
import { solveHungarian } from '../hungarian';
import { interpolateAlongGeometry, makePairKey } from '../routeLookup';
import { rainMmToRisk } from '../weather';
import type { LngLat } from '../../types/domain';

describe('Demand model (planning assumptions)', () => {
  it('computes 68 cans for 300 people needing urgent water', () => {
    expect(computeDemandQuantity('Water', 300, true)).toBe(68);
  });

  it('scales with people and urgency and never returns less than 1', () => {
    expect(computeDemandQuantity('Food', 100, false)).toBe(20);
    expect(computeDemandQuantity('Food', 100, true)).toBe(30);
    expect(computeDemandQuantity('Medkits', 1, false)).toBe(1);
    expect(computeDemandQuantity('Blankets', 0, false)).toBeGreaterThanOrEqual(1);
  });
});

describe('Rainfall risk mapping', () => {
  it('is 0 for no rain and stays within [0, 1]', () => {
    expect(rainMmToRisk(0)).toBe(0);
    for (const mm of [0.5, 2, 5, 10, 25, 200]) {
      const risk = rainMmToRisk(mm);
      expect(risk).toBeGreaterThanOrEqual(0);
      expect(risk).toBeLessThanOrEqual(1);
    }
  });

  it('never decreases as rainfall increases', () => {
    let prev = -1;
    for (let mm = 0; mm <= 40; mm += 0.5) {
      const risk = rainMmToRisk(mm);
      expect(risk).toBeGreaterThanOrEqual(prev);
      prev = risk;
    }
  });
});

describe('Route geometry helpers', () => {
  const line: LngLat[] = [
    [80.6, 16.5],
    [80.61, 16.5],
    [80.62, 16.5],
  ];

  it('builds directional pair keys', () => {
    expect(makePairKey('a', 'b')).toBe('a->b');
    expect(makePairKey('b', 'a')).not.toBe(makePairKey('a', 'b'));
  });

  it('returns start, middle and end points along the geometry', () => {
    expect(interpolateAlongGeometry(line, 0)).toEqual({ lat: 16.5, lng: 80.6 });
    expect(interpolateAlongGeometry(line, 1)).toEqual({ lat: 16.5, lng: 80.62 });
    const mid = interpolateAlongGeometry(line, 0.5);
    expect(mid.lng).toBeCloseTo(80.61, 5);
  });

  it('clamps progress outside [0, 1]', () => {
    expect(interpolateAlongGeometry(line, -2)).toEqual(interpolateAlongGeometry(line, 0));
    expect(interpolateAlongGeometry(line, 5)).toEqual(interpolateAlongGeometry(line, 1));
  });
});

describe('Hungarian matcher edge cases', () => {
  it('handles more orders than trucks', () => {
    const result = solveHungarian([[5, 1, 9, 4]]);
    expect(result).toEqual([{ row: 0, col: 1, cost: 1 }]);
  });

  it('handles more trucks than orders and leaves extra trucks unassigned', () => {
    const result = solveHungarian([[3], [1], [2]]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ row: 1, col: 0 });
  });

  it('never assigns infeasible (Infinity) pairs and supports negative costs', () => {
    const result = solveHungarian([
      [Infinity, -40],
      [Infinity, -7],
    ]);
    expect(result).toEqual([{ row: 0, col: 1, cost: -40 }]);
  });

  it('returns no assignments for an empty matrix', () => {
    expect(solveHungarian([])).toEqual([]);
  });
});

describe('Drawn flood clamping', () => {
  it('closes the ring and keeps small polygons unchanged', () => {
    const ring: LngLat[] = [
      [80.64, 16.53],
      [80.645, 16.53],
      [80.645, 16.535],
    ];
    const { polygon, clamped } = clampFloodPolygon(ring);
    expect(clamped).toBe(false);
    expect(polygon[0]).toEqual(polygon[polygon.length - 1]);
  });

  it('pulls far vertices in so the polygon stays small enough for routing', () => {
    const ring: LngLat[] = [
      [80.5, 16.4],
      [80.8, 16.4],
      [80.8, 16.65],
      [80.5, 16.65],
    ];
    expect(clampFloodPolygon(ring).clamped).toBe(true);
  });
});

describe('Field report intake validation', () => {
  it('matches sites by keyword', () => {
    expect(matchKnownSite('urgent need at singh nagar', INITIAL_SITES)?.id).toBe('site_singhnagar');
    expect(matchKnownSite('', INITIAL_SITES)).toBeNull();
  });

  it('parses the offline example deterministically with engine-computed quantity', () => {
    const parsed = parseOrderDeterministic(
      'Singh Nagar shelter, 300 people, urgent water',
      INITIAL_SITES
    );
    expect(parsed).toMatchObject({
      siteId: 'site_singhnagar',
      item: 'Water',
      peopleCount: 300,
      urgent: true,
      quantity: 68,
    });
  });

  it('rejects AI output with unknown items, non-integer or absurd people counts, or missing fields', () => {
    const good = { site: 'Singh Nagar', item: 'Water', people: 300, urgent: true };
    expect(validateGeminiIntakePayload(good, INITIAL_SITES)?.people).toBe(300);
    expect(validateGeminiIntakePayload({ ...good, item: 'Weapons' }, INITIAL_SITES)).toBeNull();
    expect(validateGeminiIntakePayload({ ...good, people: 2.5 }, INITIAL_SITES)).toBeNull();
    expect(validateGeminiIntakePayload({ ...good, people: 5_000_000 }, INITIAL_SITES)).toBeNull();
    expect(validateGeminiIntakePayload({ ...good, urgent: 'yes' }, INITIAL_SITES)).toBeNull();
    expect(validateGeminiIntakePayload({ ...good, site: 'Atlantis' }, INITIAL_SITES)).toBeNull();
    expect(validateGeminiIntakePayload('not an object', INITIAL_SITES)).toBeNull();
  });

  it('rejects AI explanations that contain numbers the engine did not produce', () => {
    expect(validateWhySentence('GGH chosen: priority 0.60, ETA 16.5 min.', [0.6, 16.5])).toBe(true);
    expect(validateWhySentence('GGH chosen: priority 0.60, ETA 12 min.', [0.6, 16.5])).toBe(false);
    expect(validateWhySentence('Lower cost route chosen.', [])).toBe(false);
    expect(validateWhySentence('A \u2014 B', [])).toBe(false);
  });
});
