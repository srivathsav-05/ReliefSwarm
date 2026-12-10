import { useEffect, useRef, useState } from 'react';
import { CommanderDock } from './components/CommanderDock';
import { FooterBar } from './components/FooterBar';
import { MapView } from './components/MapView';
import { RightPanel } from './components/RightPanel';
import { TopBar } from './components/TopBar';
import { SAVED_FLOOD_SHAPES } from './data/floodShapes';
import { resolveOnlineFloodReroute } from './engine/floodReroute';
import { parseReliefNeedInput } from './engine/geminiClient';
import {
  addAdHocOrder,
  applyInjectedFlood,
  clearActiveFloods,
  createInitialSimulationState,
  resolveCommanderRequest,
  stepSimulation,
  tickCommanderQueue,
} from './engine/simulator';
import { fetchLiveWeatherReadings } from './engine/weather';
import type {
  ActiveFlood,
  CommanderResolution,
  GeminiCacheSnapshot,
  LngLat,
  RouteOption,
  RouteSnapshot,
  SimulationState,
  WeatherHazardReading,
  WeatherSnapshot,
} from './types/domain';

const TICK_INTERVAL_MS = 250;
const BASE_SIM_SEC_PER_REAL_SEC = 10;

export function App() {
  const [simState, setSimState] = useState<SimulationState>(() =>
    createInitialSimulationState()
  );
  const [snapshot, setSnapshot] = useState<RouteSnapshot | null>(null);
  const [routesStatus, setRoutesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [onlineMode, setOnlineMode] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [liveWeatherEnabled, setLiveWeatherEnabled] = useState(false);
  const [injectFloodOpen, setInjectFloodOpen] = useState(false);
  const [lastIntakeNotice, setLastIntakeNotice] = useState<string | null>(null);

  const snapshotRef = useRef<RouteSnapshot | null>(null);
  const weatherRef = useRef<WeatherSnapshot | null>(null);
  const geminiCacheRef = useRef<GeminiCacheSnapshot | null>(null);
  const liveWeatherRef = useRef<WeatherHazardReading[] | null>(null);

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

    fetch('/cache/weather_2024-08-31.json')
      .then((res) => (res.ok ? (res.json() as Promise<WeatherSnapshot>) : null))
      .then((data) => {
        if (active && data) weatherRef.current = data;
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

  // Poll live current Open-Meteo rainfall only when Online Mode + Live Weather toggle are active
  useEffect(() => {
    if (!onlineMode || !liveWeatherEnabled) {
      liveWeatherRef.current = null;
      return;
    }
    const points = weatherRef.current?.points.map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
    }));
    if (!points || points.length === 0) return;

    fetchLiveWeatherReadings(points)
      .then((readings) => {
        liveWeatherRef.current = readings;
      })
      .catch(() => {
        liveWeatherRef.current = null;
      });
  }, [onlineMode, liveWeatherEnabled]);

  // Main simulation tick + real-time 20 s Commander queue countdown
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
            geminiCacheRef.current
          );
        }
        return next;
      });
    }, TICK_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [routesStatus, onlineMode, liveWeatherEnabled]);

  const handleStartPause = () => {
    if (routesStatus !== 'ready') return;
    setSimState((prev) => ({
      ...prev,
      runState: prev.runState === 'running' ? 'paused' : 'running',
    }));
  };

  const handleReset = () => {
    setSimState(createInitialSimulationState());
    setLastIntakeNotice(null);
  };

  const handleSpeedChange = (speed: number) => {
    setSimState((prev) => ({ ...prev, speedMultiplier: speed }));
  };

  const triggerFloodWithOptionalOnlineRouting = async (flood: ActiveFlood) => {
    if (onlineMode && !rateLimited) {
      const overrides = new Map<
        string,
        { status: 'rerouted' | 'blocked'; option: RouteOption | null }
      >();
      const nextFloods = [...simState.activeFloods, flood];
      for (const truck of simState.trucks) {
        if (
          (truck.status === 'en_route_supplier' || truck.status === 'en_route_site') &&
          truck.activeLeg
        ) {
          const destId = truck.activeLeg.targetId;
          const sup = simState.suppliers.find((s) => s.id === destId);
          const site = simState.sites.find((s) => s.id === destId);
          const dest = sup ?? site;
          if (!dest) continue;

          const res = await resolveOnlineFloodReroute({
            truck,
            destCoords: { lat: dest.lat, lng: dest.lng },
            activeFloods: nextFloods,
            onRateLimit: () => setRateLimited(true),
          });
          if (res.status !== 'rate_limited') {
            overrides.set(truck.id, { status: res.status, option: res.option });
          }
        }
      }
      setSimState((prev) =>
        applyInjectedFlood(
          prev,
          flood,
          snapshotRef.current,
          overrides.size > 0 ? overrides : undefined,
          geminiCacheRef.current
        )
      );
      return;
    }

    setSimState((prev) =>
      applyInjectedFlood(prev, flood, snapshotRef.current, undefined, geminiCacheRef.current)
    );
  };

  const handleInjectSavedFlood = (shapeId: string) => {
    const shape = SAVED_FLOOD_SHAPES.find((s) => s.id === shapeId);
    if (!shape) return;
    const flood: ActiveFlood = {
      id: `fl_${shape.id}_${Date.now()}`,
      name: shape.name,
      source: 'saved',
      shapeId: shape.id,
      polygon: shape.polygon,
      createdAtSimSec: simState.simTimeSec,
    };
    void triggerFloodWithOptionalOnlineRouting(flood);
  };

  const handleInjectDrawnFlood = (polygon: LngLat[]) => {
    const flood: ActiveFlood = {
      id: `fl_drawn_${Date.now()}`,
      name: `Custom Flood Zone (${simState.activeFloods.length + 1})`,
      source: 'drawn',
      polygon,
      createdAtSimSec: simState.simTimeSec,
    };
    void triggerFloodWithOptionalOnlineRouting(flood);
  };

  const handleClearFloods = () => {
    setSimState((prev) => clearActiveFloods(prev));
  };

  const handleCommanderResolve = (requestId: string, action: CommanderResolution) => {
    setSimState((prev) => resolveCommanderRequest(prev, requestId, action, false));
  };

  const handleSubmitNeed = async (text: string) => {
    const parsed = await parseReliefNeedInput({
      text,
      sites: simState.sites,
      onlineMode: onlineMode && !rateLimited,
      geminiCache: geminiCacheRef.current,
      onRateLimit: () => setRateLimited(true),
    });
    setSimState((prev) => addAdHocOrder(prev, parsed));
    setLastIntakeNotice(
      `Added order (${parsed.source}): ${parsed.siteName}, ${parsed.quantity} ${parsed.item} (${parsed.peopleCount} people${parsed.urgent ? ', urgent' : ''})`
    );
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
        onlineMode={onlineMode}
        rateLimited={rateLimited}
        injectFloodOpen={injectFloodOpen}
        onStartPause={handleStartPause}
        onReset={handleReset}
        onSpeedChange={handleSpeedChange}
        onToggleOnline={() => {
          setOnlineMode((v) => !v);
          setRateLimited(false);
        }}
        onToggleInjectFlood={() => setInjectFloodOpen((v) => !v)}
      />

      {/* 65/35 command-center split */}
      <main className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[65fr_35fr]">
        <div className="min-h-[340px] h-full">
          <MapView
            suppliers={simState.suppliers}
            sites={simState.sites}
            orders={simState.orders}
            trucks={simState.trucks}
            activeFloods={simState.activeFloods}
            weatherReadings={simState.weatherReadings}
            weatherSourceLabel={
              liveWeatherEnabled && onlineMode
                ? 'Rainfall: Live (Open-Meteo current)'
                : simState.weatherSourceLabel
            }
            onlineMode={onlineMode}
            injectFloodOpen={injectFloodOpen}
            onCloseInjectFlood={() => setInjectFloodOpen(false)}
            onInjectSavedFlood={handleInjectSavedFlood}
            onInjectDrawnFlood={handleInjectDrawnFlood}
            onClearFloods={handleClearFloods}
          />
        </div>
        <div className="min-h-0 h-full overflow-hidden">
          <RightPanel
            state={simState}
            onlineMode={onlineMode && !rateLimited}
            liveWeatherEnabled={liveWeatherEnabled}
            onToggleLiveWeather={() => setLiveWeatherEnabled((v) => !v)}
            onSubmitNeed={handleSubmitNeed}
            lastIntakeNotice={lastIntakeNotice}
          />
        </div>
      </main>

      <CommanderDock
        queue={simState.commanderQueue}
        onResolve={handleCommanderResolve}
      />

      <FooterBar
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={routesStatus}
        onlineMode={onlineMode}
        rateLimited={rateLimited}
      />
    </div>
  );
}

export default App;
