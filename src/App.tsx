import { useEffect, useRef, useState } from 'react';
import { FooterBar } from './components/FooterBar';
import { MapView } from './components/MapView';
import { RightPanel } from './components/RightPanel';
import { TopBar } from './components/TopBar';
import { createInitialSimulationState, stepSimulation } from './engine/simulator';
import type { RouteSnapshot, SimulationState } from './types/domain';

const TICK_INTERVAL_MS = 250;
const BASE_SIM_SEC_PER_REAL_SEC = 10;

export function App() {
  const [simState, setSimState] = useState<SimulationState>(() =>
    createInitialSimulationState()
  );
  const [snapshot, setSnapshot] = useState<RouteSnapshot | null>(null);
  const [routesStatus, setRoutesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const snapshotRef = useRef<RouteSnapshot | null>(null);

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
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (simState.runState !== 'running' || routesStatus !== 'ready') return;
    const timer = window.setInterval(() => {
      setSimState((prev) => {
        if (prev.runState !== 'running' || !snapshotRef.current) return prev;
        const dtSim =
          (TICK_INTERVAL_MS / 1000) * BASE_SIM_SEC_PER_REAL_SEC * prev.speedMultiplier;
        return stepSimulation(prev, dtSim, snapshotRef.current);
      });
    }, TICK_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [simState.runState, routesStatus]);

  const handleStartPause = () => {
    if (routesStatus !== 'ready') return;
    setSimState((prev) => ({
      ...prev,
      runState: prev.runState === 'running' ? 'paused' : 'running',
    }));
  };

  const handleReset = () => {
    setSimState(createInitialSimulationState());
  };

  const handleSpeedChange = (speed: number) => {
    setSimState((prev) => ({
      ...prev,
      speedMultiplier: speed,
    }));
  };

  const routeCount = snapshot ? Object.keys(snapshot.pairs).length : 0;
  const routeProvider = snapshot ? snapshot.provider : null;

  return (
    <div className="h-screen w-screen flex flex-col bg-surface text-on-surface overflow-hidden">
      <TopBar
        runState={simState.runState}
        simTimeSec={simState.simTimeSec}
        speedMultiplier={simState.speedMultiplier}
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={routesStatus}
        onStartPause={handleStartPause}
        onReset={handleReset}
        onSpeedChange={handleSpeedChange}
      />

      {/* 65/35 command-center split */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[65fr_35fr]">
        <div className="min-h-[340px] h-full">
          <MapView
            suppliers={simState.suppliers}
            sites={simState.sites}
            trucks={simState.trucks}
          />
        </div>
        <div className="min-h-0 h-full overflow-hidden">
          <RightPanel state={simState} />
        </div>
      </main>

      <FooterBar
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={routesStatus}
      />
    </div>
  );
}

export default App;
