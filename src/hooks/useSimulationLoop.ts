import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import {
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../engine/simulator';
import type {
  GeminiCacheSnapshot,
  RouteSnapshot,
  ScenarioPack,
  SimulationState,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../types/domain';

const TICK_INTERVAL_MS = 250;
const BASE_SIM_SEC_PER_REAL_SEC = 10;

interface UseSimulationLoopParams {
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  liveWeatherRef: MutableRefObject<WeatherHazardReading[] | null>;
  activeScenarioRef: MutableRefObject<ScenarioPack | null>;
  isLiveModeRef?: MutableRefObject<boolean>;
  executeBenchmark: () => void;
  advanceAutoPlayOnTick: (
    next: SimulationState,
    snapshot: RouteSnapshot,
    geminiCache: GeminiCacheSnapshot | null,
    onDone: () => void
  ) => SimulationState;
  stopAutoPlay: () => void;
}

function loadInitialCaches(params: {
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
  vijayawadaSnapshotRef: MutableRefObject<RouteSnapshot | null>;
  vijayawadaWeatherRef: MutableRefObject<WeatherSnapshot | null>;
  geminiCacheRef: MutableRefObject<GeminiCacheSnapshot | null>;
  setSnapshot: (s: RouteSnapshot | null) => void;
  setRoutesStatus: (st: 'loading' | 'ready' | 'error') => void;
}): () => void {
  let active = true;
  fetch('/cache/routes.json')
    .then((res) => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json() as Promise<RouteSnapshot>;
    })
    .then((data) => {
      if (!active) return;
      if (!data?.pairs || Object.keys(data.pairs).length === 0)
        throw new Error('Empty route snapshot');
      params.snapshotRef.current = data;
      params.vijayawadaSnapshotRef.current = data;
      params.setSnapshot(data);
      params.setRoutesStatus('ready');
    })
    .catch((err) => {
      console.error('Route snapshot failed to load:', err);
      if (!active) return;
      params.snapshotRef.current = null;
      params.setSnapshot(null);
      params.setRoutesStatus('error');
    });

  fetch('/cache/weather_2024-08-31.json')
    .then((res) => (res.ok ? (res.json() as Promise<WeatherSnapshot>) : null))
    .then((data) => {
      if (active && data) {
        params.weatherRef.current = data;
        params.vijayawadaWeatherRef.current = data;
      }
    })
    .catch(() => undefined);

  fetch('/cache/gemini.json')
    .then((res) => (res.ok ? (res.json() as Promise<GeminiCacheSnapshot>) : null))
    .then((data) => {
      if (active && data) params.geminiCacheRef.current = data;
    })
    .catch(() => undefined);

  return () => {
    active = false;
  };
}

function advanceSimulationTick(params: {
  prev: SimulationState;
  snapshot: RouteSnapshot | null;
  weather: WeatherSnapshot | null;
  liveWeather: WeatherHazardReading[] | null;
  geminiCache: GeminiCacheSnapshot | null;
  scenarioRequests: ScenarioPack['requests'] | undefined;
  advanceAutoPlayOnTick: UseSimulationLoopParams['advanceAutoPlayOnTick'];
  executeBenchmark: () => void;
}): SimulationState {
  const {
    prev,
    snapshot,
    weather,
    liveWeather,
    geminiCache,
    scenarioRequests,
    advanceAutoPlayOnTick,
    executeBenchmark,
  } = params;
  let next =
    prev.commanderQueue.length > 0 ? tickCommanderQueue(prev, TICK_INTERVAL_MS / 1000) : prev;
  if (next.runState === 'running' && snapshot) {
    const dtSim = (TICK_INTERVAL_MS / 1000) * BASE_SIM_SEC_PER_REAL_SEC * next.speedMultiplier;
    next = stepSimulation(
      next,
      dtSim,
      snapshot,
      weather,
      liveWeather,
      geminiCache,
      scenarioRequests
    );
    next = advanceAutoPlayOnTick(next, snapshot, geminiCache, executeBenchmark);
  }
  return next;
}

function useSimulationRefs() {
  const snapshotRef = useRef<RouteSnapshot | null>(null);
  const weatherRef = useRef<WeatherSnapshot | null>(null);
  const vijayawadaSnapshotRef = useRef<RouteSnapshot | null>(null);
  const vijayawadaWeatherRef = useRef<WeatherSnapshot | null>(null);
  const geminiCacheRef = useRef<GeminiCacheSnapshot | null>(null);
  return {
    snapshotRef,
    weatherRef,
    vijayawadaSnapshotRef,
    vijayawadaWeatherRef,
    geminiCacheRef,
  };
}

function useSimulationEffects(
  params: UseSimulationLoopParams & {
    routesStatus: 'loading' | 'ready' | 'error';
    setSnapshot: (s: RouteSnapshot | null) => void;
    setRoutesStatus: (st: 'loading' | 'ready' | 'error') => void;
    setSimState: React.Dispatch<React.SetStateAction<SimulationState>>;
    refs: ReturnType<typeof useSimulationRefs>;
  }
) {
  const {
    routesStatus,
    onlineMode,
    liveWeatherEnabled,
    liveWeatherRef,
    activeScenarioRef,
    isLiveModeRef,
    executeBenchmark,
    advanceAutoPlayOnTick,
    setSnapshot,
    setRoutesStatus,
    setSimState,
    refs,
  } = params;
  const { snapshotRef, weatherRef, vijayawadaSnapshotRef, vijayawadaWeatherRef, geminiCacheRef } =
    refs;

  useEffect(
    () =>
      loadInitialCaches({
        snapshotRef,
        weatherRef,
        vijayawadaSnapshotRef,
        vijayawadaWeatherRef,
        geminiCacheRef,
        setSnapshot,
        setRoutesStatus,
      }),
    [
      snapshotRef,
      weatherRef,
      vijayawadaSnapshotRef,
      vijayawadaWeatherRef,
      geminiCacheRef,
      setSnapshot,
      setRoutesStatus,
    ]
  );

  useEffect(() => {
    if (routesStatus !== 'ready') return;
    const timer = window.setInterval(() => {
      setSimState((prev) =>
        advanceSimulationTick({
          prev,
          snapshot: snapshotRef.current,
          weather: weatherRef.current,
          liveWeather: onlineMode && liveWeatherEnabled ? liveWeatherRef.current : null,
          geminiCache: geminiCacheRef.current,
          scenarioRequests: isLiveModeRef?.current ? [] : activeScenarioRef.current?.requests,
          advanceAutoPlayOnTick,
          executeBenchmark,
        })
      );
    }, TICK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    routesStatus,
    onlineMode,
    liveWeatherEnabled,
    liveWeatherRef,
    activeScenarioRef,
    isLiveModeRef,
    executeBenchmark,
    advanceAutoPlayOnTick,
    snapshotRef,
    weatherRef,
    geminiCacheRef,
    setSimState,
  ]);
}

/** Manages initial snapshot loading, the simulation tick interval, and run-state controls. */
export function useSimulationLoop(params: UseSimulationLoopParams) {
  const { activeScenarioRef, isLiveModeRef, stopAutoPlay } = params;
  const [simState, setSimState] = useState<SimulationState>(() => createInitialSimulationState());
  const [snapshot, setSnapshot] = useState<RouteSnapshot | null>(null);
  const [routesStatus, setRoutesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const refs = useSimulationRefs();

  useSimulationEffects({
    ...params,
    routesStatus,
    setSnapshot,
    setRoutesStatus,
    setSimState,
    refs,
  });

  return {
    simState,
    setSimState,
    snapshot,
    setSnapshot,
    routesStatus,
    setRoutesStatus,
    ...refs,
    handleStartPause: () => {
      if (routesStatus !== 'ready') return;
      setSimState((prev) => ({
        ...prev,
        runState: prev.runState === 'running' ? 'paused' : 'running',
      }));
    },
    handleReset: () => {
      stopAutoPlay();
      const fresh = createInitialSimulationState(activeScenarioRef.current ?? undefined);
      if (isLiveModeRef?.current) {
        fresh.sites = [];
        fresh.suppliers = [];
        fresh.trucks = [];
        fresh.orders = [];
        fresh.weatherReadings = [];
      }
      setSimState(fresh);
    },
    handleSpeedChange: (speed: number) =>
      setSimState((prev) => ({ ...prev, speedMultiplier: speed })),
  };
}
