import { describe, expect, it } from 'vitest';
import { parseOrderDeterministic } from '../intake/text';
import { extractContainerSpec, resolveContainerDemand } from '../intake/units';
import { createInitialSimulationState } from '../simulator';

const VIJAYAWADA_SITES = createInitialSimulationState().sites;

describe('intake container unit conversion', () => {
  it('converts bottles (1 L) into 20 L Water cans with ceiling rounding and planning note', () => {
    const parsed = parseOrderDeterministic(
      '100 water bottles needed in Singh Nagar',
      VIJAYAWADA_SITES
    );
    expect(parsed).not.toBeNull();
    expect(parsed!.item).toBe('Water');
    expect(parsed!.quantity).toBe(5);
    expect(parsed!.unitNote).toBe('100 bottles x 1 L = 5 cans (planning assumption)');
  });

  it('maps cans 1:1 to Water units', () => {
    const parsed = parseOrderDeterministic('24 cans of water for Nunna', VIJAYAWADA_SITES);
    expect(parsed).not.toBeNull();
    expect(parsed!.item).toBe('Water');
    expect(parsed!.quantity).toBe(24);
    expect(parsed!.unitNote).toContain('24 cans = 24 Water units');
  });

  it('maps kits 1:1 to the named item units', () => {
    const parsed = parseOrderDeterministic('35 medkit kits needed at GGH', VIJAYAWADA_SITES);
    expect(parsed).not.toBeNull();
    expect(parsed!.item).toBe('Medkits');
    expect(parsed!.quantity).toBe(35);
    expect(parsed!.unitNote).toContain('35 kits = 35 Medkits units');
  });

  it('falls back to people-based math with a note for unrecognized container words like packets', () => {
    const parsed = parseOrderDeterministic('100 food packets for Payakapuram', VIJAYAWADA_SITES);
    expect(parsed).not.toBeNull();
    expect(parsed!.item).toBe('Food');
    expect(parsed!.quantity).toBe(20);
    expect(parsed!.unitNote).toContain("'packets' not mapped to a standard container");
  });

  it('keeps existing people-based math without container note for people requests', () => {
    const spec = extractContainerSpec('Singh Nagar shelter, 300 people, urgent water');
    expect(spec).toBeNull();
    const res = resolveContainerDemand({
      containerSpec: spec,
      item: 'Water',
      peopleCount: 300,
      urgent: true,
    });
    expect(res.quantity).toBe(68);
    expect(res.unitNote).toBeNull();
  });
});
