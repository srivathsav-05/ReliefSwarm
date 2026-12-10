import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import {
  createInitialSimulationState,
  stepSimulation,
  tickCommanderQueue,
} from '../engine/simulator';

const TICK_INTERVAL_MS = 250;
const BASE_SIM_SEC_PER_REAL_SEC = 10;
import type {
  GeminiCacheSnapshot,
  RouteSnapshot,
  ScenarioPack,
  SimulationState,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../types/domain';

interface UseSimulationLoopParams {
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  liveWeatherRef: MutableRefObject<WeatherHazardReading[] | null>;
  activeScenarioRef: MutableRefObject<ScenarioPack | null>;
  executeBenchmark: () => void;
  advanceAutoPlayOnTick: (
    next: SimulationState,
    snapshot: RouteSnapshot,
    geminiCache: GeminiCacheSnapshot | null,
    onDone: () => void
  ) => SimulationState;
  stopAutoPlay: () => void;
}

/** Manages initial snapshot loading, the simulation tick interval, and run-state controls. */
export function useSimulationLoop({
  onlineMode,
  liveWeatherEnabled,
  liveWeatherRef,
  activeScenarioRef,
  executeBenchmark,
  advanceAutoPlayOnTick,
  stopAutoPlay,
}: UseSimulationLoopParams): {
  simState: SimulationState;
  setSimState: Dispatch<SetStateAction<SimulationState>>;
  snapshot: RouteSnapshot | null;
  setSnapshot: Dispatch<SetStateAction<RouteSnapshot | null>>;
  routesStatus: 'loading' | 'ready' | 'error';
  setRoutesStatus: Dispatch<SetStateAction<'loading' | 'ready' | 'error'>>;
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
  vijayawadaSnapshotRef: MutableRefObject<RouteSnapshot | null>;
  vijayawadaWeatherRef: MutableRefObject<WeatherSnapshot | null>;
  geminiCacheRef: MutableRefObject<GeminiCacheSnapshot | null>;
  handleStartPause: () => void;
  handleReset: () => void;
  handleSpeedChange: (speed: number) => void;
} {
  const [simState, setSimState] = useState<SimulationState>(() => createInitialSimulationState());
  const [snapshot, setSnapshot] = useState<RouteSnapshot | null>(null);
  const [routesStatus, setRoutesStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const snapshotRef = useRef<RouteSnapshot | null>(null);
  const weatherRef = useRef<WeatherSnapshot | null>(null);
  const vijayawadaSnapshotRef = useRef<RouteSnapshot | null>(null);
  const vijayawadaWeatherRef = useRef<WeatherSnapshot | null>(null);
  const geminiCacheRef = useRef<GeminiCacheSnapshot | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/cache/routes.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<RouteSnapshot>;
      })
      .then((data) => {
        if (!active) return;
        if (!data || !data.pairs || Object.keys(data.pairs).length === 0) {
          throw new Error('Empty route snapshot');
        }
        snapshotRef.current = data;
        vijayawadaSnapshotRef.current = data;
        setSnapshot(data);
        setRoutesStatus('ready');
      })
      .catch((err) => {
        console.error('Route snapshot failed to load:', err);
        if (!active) return;
        snapshotRef.current = null;
        setSnapshot(null);
        setRoutesStatus('error');
      });

    fetch('/cache/weather_2024-08-31.json')
      .then((res) => (res.ok ? (res.json() as Promise<WeatherSnapshot>) : null))
      .then((data) => {
        if (active && data) {
          weatherRef.current = data;
          vijayawadaWeatherRef.current = data;
        }
      })
      .catch(() => undefined);

    fetch('/cache/gemini.json')
      .then((res) => (res.ok ? (res.json() as Promise<GeminiCacheSnapshot>) : null))
      .then((data) => {
        if (active && data) geminiCacheRef.current = data;
      })
      .catch(() => undefined);

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (routesStatus !== 'ready') return;
    const timer = window.setInterval(() => {
      setSimState((prev) => {
        let next = prev;
        if (next.commanderQueue.length > 0) {
          next = tickCommanderQueue(next, TICK_INTERVAL_MS / 1000);
        }
        if (next.runState === 'running' && snapshotRef.current) {
          const dtSim =
            (TICK_INTERVAL_MS / 1000) * BASE_SIM_SEC_PER_REAL_SEC * next.speedMultiplier;
          next = stepSimulation(
            next,
            dtSim,
            snapshotRef.current,
            weatherRef.current,
            onlineMode && liveWeatherEnabled ? liveWeatherRef.current : null,
            geminiCacheRef.current,
            activeScenarioRef.current?.requests
          );
          next = advanceAutoPlayOnTick(next, snapshotRef.current, geminiCacheRef.current, () => {
            executeBenchmark();
          });
        }
        return next;
      });
    }, TICK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [
    routesStatus,
    onlineMode,
    liveWeatherEnabled,
    liveWeatherRef,
    activeScenarioRef,
    executeBenchmark,
    advanceAutoPlayOnTick,
  ]);

  const handleStartPause = () => {
    if (routesStatus !== 'ready') return;
    setSimState((prev) => ({
      ...prev,
      runState: prev.runState === 'running' ? 'paused' : 'running',
    }));
  };

  const handleReset = () => {
    stopAutoPlay();
    setSimState(createInitialSimulationState(activeScenarioRef.current ?? undefined));
  };

  const handleSpeedChange = (speed: number) => {
    setSimState((prev) => ({ ...prev, speedMultiplier: speed }));
  };

  return {
    simState,
    setSimState,
    snapshot,
    setSnapshot,
    routesStatus,
    setRoutesStatus,
    snapshotRef,
    weatherRef,
    vijayawadaSnapshotRef,
    vijayawadaWeatherRef,
    geminiCacheRef,
    handleStartPause,
    handleReset,
    handleSpeedChange,
  };
}
