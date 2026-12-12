import { describe, expect, it } from 'vitest';
import { parseOrderDeterministic, parseOrderWithClarification } from '../intake/text';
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

  it('maps food packets 1:1 to Food ration units with planning assumption note', () => {
    const parsed = parseOrderDeterministic('100 food packets for Payakapuram', VIJAYAWADA_SITES);
    expect(parsed).not.toBeNull();
    expect(parsed!.item).toBe('Food');
    expect(parsed!.quantity).toBe(100);
    expect(parsed!.unitNote).toBe('100 packets = 100 Food ration units (planning assumption)');
  });

  it('marks truly unknown containers like bags or boxes as Needs clarification and creates no order', () => {
    const bagsRes = parseOrderWithClarification('50 food bags for Payakapuram', VIJAYAWADA_SITES);
    expect(bagsRes.ok).toBe(false);
    if (!bagsRes.ok) {
      expect(bagsRes.message).toContain('Needs clarification');
      expect(bagsRes.message).toContain('50 bags');
    }

    const boxesRes = parseOrderWithClarification('30 food boxes for Nunna', VIJAYAWADA_SITES);
    expect(boxesRes.ok).toBe(false);
    if (!boxesRes.ok) {
      expect(boxesRes.message).toContain('Needs clarification');
      expect(boxesRes.message).toContain('30 boxes');
    }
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
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.quantity).toBe(68);
      expect(res.unitNote).toBeNull();
    }
  });
});
