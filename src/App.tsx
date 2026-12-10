import { useCallback, useEffect, useRef, useState } from 'react';
import { CommanderDock } from './components/CommanderDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EventPickerModal, type ScenarioChoiceId } from './components/EventPickerModal';
import { FooterBar } from './components/FooterBar';
import { MapView } from './components/MapView';
import { RightPanel, type PanelTab } from './components/RightPanel';
import { TopBar } from './components/TopBar';
import { DEMO_FLOOD_SHAPE_ID, shouldTriggerDemoFlood } from './data/demoFlood';
import { SAVED_FLOOD_SHAPES } from './data/floodShapes';
import { runHeadlessBenchmark, type BenchmarkReport } from './engine/benchmark';
import { resolveOnlineFloodReroute } from './engine/floodReroute';
import {
  analyzeFloodPhotoInput,
  parseReliefNeedInput,
  parseVoiceOrderInput,
} from './engine/geminiClient';
import { fetchLiveHazardsFeed } from './engine/liveHazards';
import {
  addAdHocOrder,
  applyInjectedFlood,
  clearActiveFloods,
  createInitialSimulationState,
  resolveCommanderRequest,
  stepSimulation,
  tickCommanderQueue,
  triggerGpsDropout,
} from './engine/simulator';
import { fetchLiveWeatherReadings } from './engine/weather';
import type {
  ActiveFlood,
  CommanderResolution,
  GeminiCacheSnapshot,
  LngLat,
  RouteOption,
  RouteSnapshot,
  ScenarioPack,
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

  const [activeTab, setActiveTab] = useState<PanelTab>('overview');
  const [benchmarkReport, setBenchmarkReport] = useState<BenchmarkReport | null>(null);
  const [benchmarkRunning, setBenchmarkRunning] = useState(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [autoPlayActive, setAutoPlayActive] = useState(false);
  const [autoPlayStage, setAutoPlayStage] = useState<string | null>(null);
  const [scenarioChoice, setScenarioChoice] = useState<ScenarioChoiceId>('vijayawada-scripted');
  const [activeScenario, setActiveScenario] = useState<ScenarioPack | null>(null);
  const [eventPickerOpen, setEventPickerOpen] = useState(true);
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [liveStatusText, setLiveStatusText] = useState<string | null>(null);
  // Screen-reader announcements for events that need attention (not every feed line).
  const [srAlert, setSrAlert] = useState('');
  const [srStatus, setSrStatus] = useState('');
  const workerRef = useRef<Worker | null>(null);

  const snapshotRef = useRef<RouteSnapshot | null>(null);
  const weatherRef = useRef<WeatherSnapshot | null>(null);
  const vijayawadaSnapshotRef = useRef<RouteSnapshot | null>(null);
  const vijayawadaWeatherRef = useRef<WeatherSnapshot | null>(null);
  const activeScenarioRef = useRef<ScenarioPack | null>(null);
  activeScenarioRef.current = activeScenario;
  const geminiCacheRef = useRef<GeminiCacheSnapshot | null>(null);
  const liveWeatherRef = useRef<WeatherHazardReading[] | null>(null);
  const autoPlayRef = useRef(false);
  autoPlayRef.current = autoPlayActive;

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

  const executeBenchmark = useCallback(() => {
    if (!snapshotRef.current || benchmarkRunning) return;
    setBenchmarkRunning(true);
    setBenchmarkProgress({ completed: 0, total: 30 });
    setActiveTab('benchmark');

    if (typeof Worker !== 'undefined') {
      workerRef.current?.terminate();
      const worker = new Worker(
        new URL('./workers/benchmark.worker.ts', import.meta.url),
        { type: 'module' }
      );
      workerRef.current = worker;
      worker.onmessage = (
        event: MessageEvent<
          | { type: 'progress'; completed: number; total: number }
          | { type: 'done'; report: BenchmarkReport }
        >
      ) => {
        if (event.data.type === 'progress') {
          setBenchmarkProgress({ completed: event.data.completed, total: event.data.total });
        } else if (event.data.type === 'done') {
          setBenchmarkReport(event.data.report);
          setBenchmarkRunning(false);
          setBenchmarkProgress(null);
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
        }
      };
      worker.onerror = () => {
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        const report = runHeadlessBenchmark(
          snapshotRef.current!,
          weatherRef.current,
          30,
          undefined,
          activeScenarioRef.current ?? undefined
        );
        setBenchmarkReport(report);
        setBenchmarkRunning(false);
        setBenchmarkProgress(null);
      };
      worker.postMessage({
        snapshot: snapshotRef.current,
        weather: weatherRef.current,
        runCount: 30,
        scenario: activeScenarioRef.current ?? undefined,
      });
      return;
    }

    window.setTimeout(() => {
      try {
        const report = runHeadlessBenchmark(
          snapshotRef.current!,
          weatherRef.current,
          30,
          undefined,
          activeScenarioRef.current ?? undefined
        );
        setBenchmarkReport(report);
      } finally {
        setBenchmarkRunning(false);
        setBenchmarkProgress(null);
      }
    }, 20);
  }, [benchmarkRunning]);

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
    };
  }, []);

  // Main simulation tick + real-time 20 s Commander queue countdown + Auto-Play orchestration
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

          // Conditional Auto-Play demo flood trigger: works at ANY sim speed (1x..10x)
          if (autoPlayRef.current && shouldTriggerDemoFlood(next)) {
            const shape = SAVED_FLOOD_SHAPES.find((s) => s.id === DEMO_FLOOD_SHAPE_ID);
            if (shape) {
              next = applyInjectedFlood(
                next,
                {
                  id: `fl_demo_${shape.id}_${Math.round(next.simTimeSec)}`,
                  name: shape.name,
                  source: 'saved',
                  shapeId: shape.id,
                  polygon: shape.polygon,
                  createdAtSimSec: next.simTimeSec,
                },
                snapshotRef.current,
                undefined,
                geminiCacheRef.current
              );
              setAutoPlayStage(
                `Auto-Play: ${shape.name} hit Truck 2 -> Rerouted -> Finishing deliveries & benchmark`
              );
            }
          }

          // Auto-Play completion check after demo flood has triggered & deliveries progressed
          if (
            autoPlayRef.current &&
            next.activeFloods.some((f) => f.shapeId === DEMO_FLOOD_SHAPE_ID) &&
            next.simTimeSec >= 900
          ) {
            autoPlayRef.current = false;
            setAutoPlayActive(false);
            setAutoPlayStage('Auto-Play complete: 30-run Benchmark ready');
            window.setTimeout(() => {
              executeBenchmark();
            }, 50);
          }
        }
        return next;
      });
    }, TICK_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [routesStatus, onlineMode, liveWeatherEnabled, executeBenchmark]);

  const handleStartPause = () => {
    if (routesStatus !== 'ready') return;
    setSimState((prev) => ({
      ...prev,
      runState: prev.runState === 'running' ? 'paused' : 'running',
    }));
  };

  const handleSelectScenario = async (choice: ScenarioChoiceId) => {
    setAutoPlayActive(false);
    setAutoPlayStage(null);
    setBenchmarkReport(null);
    setLastIntakeNotice(null);

    if (choice === 'vijayawada-scripted' || choice === 'live-andhra') {
      setScenarioChoice(choice);
      setActiveScenario(null);
      activeScenarioRef.current = null;
      if (vijayawadaSnapshotRef.current) {
        snapshotRef.current = vijayawadaSnapshotRef.current;
        setSnapshot(vijayawadaSnapshotRef.current);
        setRoutesStatus('ready');
      }
      if (vijayawadaWeatherRef.current) {
        weatherRef.current = vijayawadaWeatherRef.current;
      }
      const fresh = createInitialSimulationState();
      if (choice === 'live-andhra') {
        setOnlineMode(true);
        setLiveWeatherEnabled(true);
        const pts = (vijayawadaWeatherRef.current?.points ?? []).map((p) => ({
          id: p.id,
          name: p.name,
          lat: p.lat,
          lng: p.lng,
        }));
        setLoadingReplay(true);
        try {
          const live = await fetchLiveHazardsFeed({
            points: pts.length > 0 ? pts : [{ id: 'vja', name: 'Vijayawada', lat: 16.5062, lng: 80.648 }],
            centerLat: 16.5062,
            centerLng: 80.648,
          });
          if (live.weatherReadings.length > 0) {
            liveWeatherRef.current = live.weatherReadings;
            fresh.weatherReadings = live.weatherReadings;
          }
          fresh.weatherSourceLabel = `Live: Open-Meteo + GloFAS (${live.riverDischargeM3s} m3/s) + GDACS (${live.gdacsEvents.length})`;
          setLiveStatusText(live.summaryText);
        } finally {
          setLoadingReplay(false);
        }
      } else {
        setLiveStatusText(null);
      }
      setSimState(fresh);
      setEventPickerOpen(false);
      return;
    }

    setLoadingReplay(true);
    try {
      const res = await fetch(`/cache/scenarios/${choice}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const pack = (await res.json()) as ScenarioPack;
      setScenarioChoice(choice);
      setActiveScenario(pack);
      activeScenarioRef.current = pack;
      snapshotRef.current = pack.routes;
      weatherRef.current = pack.weather;
      setSnapshot(pack.routes);
      setRoutesStatus('ready');
      setSimState(createInitialSimulationState(pack));
      setActiveTab('data');
      setEventPickerOpen(false);
    } catch (err) {
      console.error('Failed to load replay scenario:', err);
      setSrAlert('Replay scenario snapshot failed to load.');
    } finally {
      setLoadingReplay(false);
    }
  };

  const handleReset = () => {
    setAutoPlayActive(false);
    setAutoPlayStage(null);
    setSimState(createInitialSimulationState(activeScenarioRef.current ?? undefined));
    setLastIntakeNotice(null);
  };

  const handleToggleAutoPlay = () => {
    if (routesStatus !== 'ready') return;
    if (autoPlayActive) {
      setAutoPlayActive(false);
      setAutoPlayStage(null);
      return;
    }
    const fresh = createInitialSimulationState(activeScenarioRef.current ?? undefined);
    fresh.runState = 'running';
    fresh.speedMultiplier = 5;
    setSimState(fresh);
    setActiveTab('overview');
    setAutoPlayActive(true);
    setAutoPlayStage('Auto-Play: Wave 1 & GGH Hospital vs Benz Circle Depot -> Waiting for demo flood');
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
    const pool = activeScenario?.floodShapes ?? SAVED_FLOOD_SHAPES;
    const shape = pool.find((s) => s.id === shapeId);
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

  const handleGpsDropout = () => {
    setSimState((prev) => triggerGpsDropout(prev));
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

  const handleSubmitVoiceAudio = async (base64Data: string, mimeType: string) => {
    const { transcript, parsed } = await parseVoiceOrderInput({
      base64Data,
      mimeType,
      sites: simState.sites,
      onlineMode: onlineMode && !rateLimited,
      onRateLimit: () => setRateLimited(true),
    });
    setSimState((prev) => addAdHocOrder(prev, parsed));
    setLastIntakeNotice(
      `Voice order (${parsed.source}): "${transcript}" -> ${parsed.siteName}, ${parsed.quantity} ${parsed.item}`
    );
  };

  const handleSubmitFloodPhoto = async (
    base64Data: string,
    mimeType: string,
    fileName: string
  ) => {
    const targetShape = (activeScenario?.floodShapes ?? SAVED_FLOOD_SHAPES)[0];
    const analysis = await analyzeFloodPhotoInput({
      base64Data,
      mimeType,
      locationHint: targetShape?.name ?? fileName,
      onlineMode: onlineMode && !rateLimited,
      onRateLimit: () => setRateLimited(true),
    });
    if (analysis.flooded && targetShape) {
      await triggerFloodWithOptionalOnlineRouting({
        id: `fl_photo_${Date.now()}`,
        name: `Photo: ${targetShape.name}`,
        source: 'saved',
        shapeId: targetShape.id,
        polygon: targetShape.polygon,
        createdAtSimSec: simState.simTimeSec,
      });
    }
    setLastIntakeNotice(`Photo-to-Reroute (${analysis.source}): ${analysis.summary}`);
  };

  const routeCount = snapshot ? Object.keys(snapshot.pairs).length : 0;
  const routeProvider = snapshot ? snapshot.provider : null;

  const commanderHead = simState.commanderQueue[0] ?? null;
  useEffect(() => {
    if (!commanderHead) return;
    setSrAlert(
      `Human Commander decision needed for ${commanderHead.truckName}: ${commanderHead.reason}. ` +
        `The safest option (${commanderHead.safestAction}) is applied after 20 seconds.`
    );
  }, [commanderHead?.id]);

  const floodCount = simState.activeFloods.length;
  const latestFloodName = simState.activeFloods[floodCount - 1]?.name;
  useEffect(() => {
    setSrStatus(
      floodCount > 0 && latestFloodName
        ? `Flood zone active: ${latestFloodName}. Routes are being checked.`
        : ''
    );
  }, [floodCount, latestFloodName]);

  useEffect(() => {
    if (benchmarkReport) setSrStatus('Benchmark finished. Results are in the Benchmark tab.');
  }, [benchmarkReport]);

  return (
    <div className="h-screen w-screen flex flex-col bg-surface text-on-surface overflow-hidden">
      <a href="#operations-panel" className="skip-link">
        Skip to operations panel
      </a>
      <div className="sr-only" role="alert" aria-live="assertive">
        {srAlert}
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {srStatus}
      </div>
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
        autoPlayActive={autoPlayActive}
        benchmarkRunning={benchmarkRunning}
        benchmarkProgress={benchmarkProgress}
        scenarioLabel={
          activeScenario
            ? 'Nellore (Replay 2023)'
            : scenarioChoice === 'live-andhra'
              ? 'Live: Andhra Hazards'
              : 'Vijayawada (Simulated)'
        }
        onOpenEventPicker={() => setEventPickerOpen(true)}
        onStartPause={handleStartPause}
        onReset={handleReset}
        onSpeedChange={handleSpeedChange}
        onToggleOnline={() => {
          setOnlineMode((v) => !v);
          setRateLimited(false);
        }}
        onToggleInjectFlood={() => setInjectFloodOpen((v) => !v)}
        onGpsDropout={handleGpsDropout}
        onRunBenchmark={executeBenchmark}
        onToggleAutoPlay={handleToggleAutoPlay}
      />

      {/* 65/35 command-center split wrapped in ErrorBoundaries */}
      <main
        aria-label="Relief operations"
        className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[65fr_35fr]"
      >
        <section aria-label="Map of trucks, Regional Suppliers, relief sites and flood zones" className="min-h-[340px] h-full">
          <ErrorBoundary label="Map View">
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
              mapCenter={activeScenario?.mapCenter}
              mapZoom={activeScenario?.mapZoom}
              floodShapes={activeScenario?.floodShapes}
              onCloseInjectFlood={() => setInjectFloodOpen(false)}
              onInjectSavedFlood={handleInjectSavedFlood}
              onInjectDrawnFlood={handleInjectDrawnFlood}
              onClearFloods={handleClearFloods}
            />
          </ErrorBoundary>
        </section>
        <div className="min-h-0 h-full overflow-hidden">
          <ErrorBoundary label="Operations Panel">
            <RightPanel
              state={simState}
              onlineMode={onlineMode && !rateLimited}
              liveWeatherEnabled={liveWeatherEnabled}
              onToggleLiveWeather={() => setLiveWeatherEnabled((v) => !v)}
              onSubmitNeed={handleSubmitNeed}
              lastIntakeNotice={lastIntakeNotice}
              benchmarkReport={benchmarkReport}
              benchmarkRunning={benchmarkRunning}
              benchmarkProgress={benchmarkProgress}
              onRunBenchmark={executeBenchmark}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              autoPlayStage={autoPlayStage}
              dataSources={activeScenario?.dataSources}
              dischargeTimeline={activeScenario?.dischargeTimeline}
              onSubmitVoiceAudio={handleSubmitVoiceAudio}
              onSubmitFloodPhoto={handleSubmitFloodPhoto}
              liveStatusText={liveStatusText}
            />
          </ErrorBoundary>
        </div>
      </main>

      <CommanderDock
        queue={simState.commanderQueue}
        onResolve={handleCommanderResolve}
      />

      <EventPickerModal
        open={eventPickerOpen}
        currentChoice={scenarioChoice}
        loadingReplay={loadingReplay}
        onSelect={(choice) => void handleSelectScenario(choice)}
        onClose={() => setEventPickerOpen(false)}
      />

      <FooterBar
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={routesStatus}
        onlineMode={onlineMode}
        rateLimited={rateLimited}
        scenarioFooterText={
          activeScenario
            ? 'Census 2011 + Open-Meteo (2023) + GloFAS + OSM Overpass | Fleet & stock: Simulated'
            : undefined
        }
      />
    </div>
  );
}

export default App;
