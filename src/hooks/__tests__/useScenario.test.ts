// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createInitialSimulationState } from '../../engine/simulator';
import type { RouteSnapshot, WeatherSnapshot } from '../../types/domain';
import { useScenario } from '../useScenario';

describe('useScenario mode reset', () => {
  it('resets onlineMode and liveWeatherEnabled to false when switching from Live to Vijayawada', async () => {
    let onlineMode = true;
    let liveWeatherEnabled = true;
    const setOnlineMode = vi.fn((val: boolean) => {
      onlineMode = val;
    });
    const setLiveWeatherEnabled = vi.fn((val: boolean) => {
      liveWeatherEnabled = val;
    });
    const snapshotRef = { current: null as RouteSnapshot | null };
    const weatherRef = { current: null as WeatherSnapshot | null };
    const vijayawadaSnapshotRef = {
      current: {
        generatedAt: '2026-01-01',
        provider: 'ors',
        requestCount: 1,
        pairs: {},
      } as RouteSnapshot,
    };
    const vijayawadaWeatherRef = {
      current: {
        source: 'archive',
        startIso: '',
        endIso: '',
        times: [],
        points: [],
      } as WeatherSnapshot,
    };

    const { result } = renderHook(() =>
      useScenario({
        stopAutoPlay: vi.fn(),
        setBenchmarkReport: vi.fn(),
        setLastIntakeNotice: vi.fn(),
        setOnlineMode,
        setLiveWeatherEnabled,
        setSimState: vi.fn((next) => {
          void next;
          createInitialSimulationState();
        }),
        setSnapshot: vi.fn(),
        setRoutesStatus: vi.fn(),
        setActiveTab: vi.fn(),
        setLiveFeed: vi.fn(),
        setLiveStatusText: vi.fn(),
        loadLiveAndhraFeed: vi.fn(async () => ({
          fetchedAt: '2026-01-01T00:00:00Z',
          source: 'live' as const,
          weatherReadings: [],
          riverDischargeM3s: null,
          gdacsEvents: [],
          errors: [],
          summaryText: 'Live test feed',
        })),
        snapshotRef,
        weatherRef,
        vijayawadaSnapshotRef,
        vijayawadaWeatherRef,
      })
    );

    await act(async () => {
      await result.current.handleSelectScenario('live-andhra');
    });
    expect(onlineMode).toBe(true);
    expect(liveWeatherEnabled).toBe(true);

    await act(async () => {
      await result.current.handleSelectScenario('vijayawada-scripted');
    });
    expect(onlineMode).toBe(false);
    expect(liveWeatherEnabled).toBe(false);
    expect(result.current.scenarioChoice).toBe('vijayawada-scripted');
  });
});
