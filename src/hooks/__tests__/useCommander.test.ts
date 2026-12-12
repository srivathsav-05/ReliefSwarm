// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createInitialSimulationState } from '../../engine/simulator';
import { useCommander } from '../useCommander';

function useHarness() {
  const [simState, setSimState] = useState(() => createInitialSimulationState());
  const commander = useCommander({
    simState,
    setSimState,
    onlineMode: false,
    rateLimited: false,
    setRateLimited: vi.fn(),
    activeScenarioRef: { current: null },
    snapshotRef: { current: null },
    geminiCacheRef: { current: null },
  });
  return { commander, setSimState };
}

describe('useCommander GPS dropout notice', () => {
  it('shows the notice while the dropout is active', () => {
    const { result } = renderHook(() => useHarness());
    act(() => result.current.commander.handleGpsDropout());
    expect(result.current.commander.gpsNotice).toContain('GPS dropout injected');
  });

  it('clears the notice when the simulation is replaced (scenario switch or reset)', () => {
    const { result } = renderHook(() => useHarness());
    act(() => result.current.commander.handleGpsDropout());
    expect(result.current.commander.gpsNotice).not.toBeNull();
    act(() => result.current.setSimState(createInitialSimulationState()));
    expect(result.current.commander.gpsNotice).toBeNull();
  });

  it('clears the notice once the 10 sim minute dropout has expired', () => {
    const { result } = renderHook(() => useHarness());
    act(() => result.current.commander.handleGpsDropout());
    act(() =>
      result.current.setSimState((prev) => ({ ...prev, simTimeSec: prev.simTimeSec + 601 }))
    );
    expect(result.current.commander.gpsNotice).toBeNull();
  });
});
