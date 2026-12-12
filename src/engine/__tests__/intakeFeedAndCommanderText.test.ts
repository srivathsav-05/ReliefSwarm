import { describe, expect, it } from 'vitest';
import type { CommanderRequest } from '../../types/domain';
import { parseOrderDeterministic } from '../intake/text';
import { explainSafestAction } from '../sim/commanderExplain';
import { addAdHocOrder, createInitialSimulationState } from '../simulator';

const VIJAYAWADA_SITES = createInitialSimulationState().sites;

describe('intake people count and feed wording', () => {
  it('does not read a container count as people ("50 food packets")', () => {
    const parsed = parseOrderDeterministic('50 food packets at Payakapuram', VIJAYAWADA_SITES);
    expect(parsed).not.toBeNull();
    expect(parsed!.quantity).toBe(50);
    expect(parsed!.peopleCount).not.toBe(50);

    const state = addAdHocOrder(createInitialSimulationState(), parsed!);
    const line = state.feed[0].message;
    expect(line).toContain('requests 50 Food');
    expect(line).toContain('50 packets = 50 Food ration units');
    expect(line).not.toContain('50 people');
  });

  it('still reads an explicit people count and prints it in the feed', () => {
    const parsed = parseOrderDeterministic('water for 200 people at Nunna', VIJAYAWADA_SITES);
    expect(parsed).not.toBeNull();
    expect(parsed!.peopleCount).toBe(200);
    expect(parsed!.unitNote).toBeUndefined();

    const state = addAdHocOrder(createInitialSimulationState(), parsed!);
    expect(state.feed[0].message).toContain('(200 people)');
  });
});

describe('Commander timeout explanation', () => {
  const base = { primaryOption: { riskPenaltyMinutes: 10.8 } } as unknown as CommanderRequest;

  it('explains approve as no high-risk zone crossed, with the risk penalty', () => {
    expect(explainSafestAction({ ...base, safestAction: 'approve' })).toBe(
      'No high-risk zone crossed (risk +10.8 min)'
    );
  });

  it('explains reroute and reject as high-risk crossings', () => {
    expect(explainSafestAction({ ...base, safestAction: 'reroute' })).toContain('safer detour');
    expect(explainSafestAction({ ...base, safestAction: 'reject' })).toContain('no safe detour');
  });
});
