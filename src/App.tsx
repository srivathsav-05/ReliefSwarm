import { useEffect, useRef, useState } from 'react';
import { CommanderDock } from './components/CommanderDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EventPickerModal, type ScenarioChoiceId } from './components/EventPickerModal';
import { FooterBar } from './components/FooterBar';
import { MapView } from './components/MapView';
import { RightPanel, type PanelTab } from './components/RightPanel';
import { TopBar } from './components/TopBar';
import { SAVED_FLOOD_SHAPES } from './data/floodShapes';
import { resolveOnlineFloodReroute } from './engine/floodReroute';
import {
  analyzeFloodPhotoInput,
  parseReliefNeedInput,
  parseVoiceOrderInput,
} from './engine/geminiClient';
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
import { useAutoPlay } from './hooks/useAutoPlay';
import { useBenchmarkWorker } from './hooks/useBenchmarkWorker';
import { useLiveHazards } from './hooks/useLiveHazards';
import type {
  ActiveFlood,
  CommanderResolution,
  GeminiCacheSnapshot,
  LngLat,
  RouteOption,
  RouteSnapshot,
  ScenarioPack,
  SimulationState,
  WeatherSnapshot,
} from './types/domain';

const TICK_INTERVAL_MS = 250;
const BASE_SIM_SEC_PER_REAL_SEC = 10;

export function App() {
  const [simState, setSimState] = useState<SimulationState>(() => createInitialSimulationState());
  const [snapshot, setSnapshot] = useState<RouteSnapshot | null>(null);
  const [routesStatus, setRoutesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [onlineMode, setOnlineMode] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [liveWeatherEnabled, setLiveWeatherEnabled] = useState(false);
  const [injectFloodOpen, setInjectFloodOpen] = useState(false);
  const [lastIntakeNotice, setLastIntakeNotice] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<PanelTab>('overview');
  const [scenarioChoice, setScenarioChoice] = useState<ScenarioChoiceId>('vijayawada-scripted');
  const [activeScenario, setActiveScenario] = useState<ScenarioPack | null>(null);
  const [eventPickerOpen, setEventPickerOpen] = useState(true);
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [selectedGdacsId, setSelectedGdacsId] = useState<string | null>(null);

  const snapshotRef = useRef<RouteSnapshot | null>(null);
  const weatherRef = useRef<WeatherSnapshot | null>(null);
  const vijayawadaSnapshotRef = useRef<RouteSnapshot | null>(null);
  const vijayawadaWeatherRef = useRef<WeatherSnapshot | null>(null);
  const activeScenarioRef = useRef<ScenarioPack | null>(null);
  useEffect(() => {
    activeScenarioRef.current = activeScenario;
  }, [activeScenario]);
  const geminiCacheRef = useRef<GeminiCacheSnapshot | null>(null);

  const {
    benchmarkReport,
    setBenchmarkReport,
    benchmarkRunning,
    benchmarkProgress,
    executeBenchmark,
  } = useBenchmarkWorker({
    snapshotRef,
    weatherRef,
    activeScenarioRef,
    setActiveTab,
  });

  const {
    liveWeatherRef,
    liveFeed,
    setLiveFeed,
    liveRefreshing,
    liveStatusText,
    setLiveStatusText,
    loadLiveAndhraFeed,
  } = useLiveHazards({
    onlineMode,
    liveWeatherEnabled,
    weatherRef,
  });

  const {
    autoPlayActive,
    setAutoPlayActive,
    autoPlayStage,
    setAutoPlayStage,
    stopAutoPlay,
    advanceAutoPlayOnTick,
  } = useAutoPlay();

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

  const handleSelectScenario = async (choice: ScenarioChoiceId) => {
    stopAutoPlay();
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
          const live = await loadLiveAndhraFeed(pts);
          if (live.weatherReadings && live.weatherReadings.length > 0) {
            fresh.weatherReadings = live.weatherReadings;
          }
          const dischargeLabel =
            live.riverDischargeM3s !== null ? `${live.riverDischargeM3s} m3/s` : 'unavailable';
          const gdacsLabel =
            live.gdacsEvents !== null ? String(live.gdacsEvents.length) : 'unavailable';
          fresh.weatherSourceLabel = `Live: Open-Meteo + GloFAS (${dischargeLabel}) + GDACS (${gdacsLabel})`;
        } finally {
          setLoadingReplay(false);
        }
      } else {
        setLiveFeed(null);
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
      setLiveFeed(null);
      setLiveStatusText(null);
      setSimState(createInitialSimulationState(pack));
      setActiveTab('data');
      setEventPickerOpen(false);
    } catch (err) {
      console.error('Failed to load replay scenario:', err);
    } finally {
      setLoadingReplay(false);
    }
  };

  const handleReset = () => {
    stopAutoPlay();
    setSimState(createInitialSimulationState(activeScenarioRef.current ?? undefined));
    setLastIntakeNotice(null);
  };

  const handleToggleAutoPlay = () => {
    if (routesStatus !== 'ready') return;
    if (autoPlayActive) {
      stopAutoPlay();
      return;
    }
    const fresh = createInitialSimulationState(activeScenarioRef.current ?? undefined);
    fresh.runState = 'running';
    fresh.speedMultiplier = 5;
    setSimState(fresh);
    setActiveTab('overview');
    setAutoPlayActive(true);
    setAutoPlayStage(
      'Auto-Play: Wave 1 & GGH Hospital vs Benz Circle Depot -> Waiting for demo flood'
    );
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

  const handleRefreshLive = async () => {
    setSelectedGdacsId(null);
    const pts = (vijayawadaWeatherRef.current?.points ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
    }));
    const live = await loadLiveAndhraFeed(pts);
    const dischargeLabel =
      live.riverDischargeM3s !== null ? `${live.riverDischargeM3s} m3/s` : 'unavailable';
    const gdacsLabel = live.gdacsEvents !== null ? String(live.gdacsEvents.length) : 'unavailable';
    setSimState((prev) => ({
      ...prev,
      weatherReadings: live.weatherReadings ?? prev.weatherReadings,
      weatherSourceLabel: `Live: Open-Meteo + GloFAS (${dischargeLabel}) + GDACS (${gdacsLabel})`,
    }));
  };

  const handleSubmitNeed = async (text: string): Promise<boolean> => {
    const result = await parseReliefNeedInput({
      text,
      sites: simState.sites,
      onlineMode: onlineMode && !rateLimited,
      geminiCache: geminiCacheRef.current,
      onRateLimit: () => setRateLimited(true),
    });
    if (!result.ok) {
      setLastIntakeNotice(result.message);
      return false;
    }
    setSimState((prev) => addAdHocOrder(prev, result.order));
    setLastIntakeNotice(
      `Added order (${result.order.source}): ${result.order.siteName}, ${result.order.quantity} ${result.order.item} (${result.order.peopleCount} people${result.order.urgent ? ', urgent' : ''})`
    );
    return true;
  };

  const handleSubmitVoiceAudio = async (
    base64Data: string,
    mimeType: string
  ): Promise<{ ok: boolean; transcript?: string }> => {
    const result = await parseVoiceOrderInput({
      base64Data,
      mimeType,
      sites: simState.sites,
      onlineMode: onlineMode && !rateLimited,
      onRateLimit: () => setRateLimited(true),
    });
    if (!result.ok) {
      setLastIntakeNotice(result.message);
      return { ok: false, transcript: result.transcript };
    }
    setSimState((prev) => addAdHocOrder(prev, result.parsed));
    setLastIntakeNotice(
      `Voice order (${result.parsed.source}): "${result.transcript}" -> ${result.parsed.siteName}, ${result.parsed.quantity} ${result.parsed.item}`
    );
    return { ok: true, transcript: result.transcript };
  };

  const handleSubmitFloodPhoto = async (base64Data: string, mimeType: string, fileName: string) => {
    const targetShape = (activeScenario?.floodShapes ?? SAVED_FLOOD_SHAPES)[0];
    const analysis = await analyzeFloodPhotoInput({
      base64Data,
      mimeType,
      locationHint: targetShape?.name ?? fileName,
      onlineMode: onlineMode && !rateLimited,
      onRateLimit: () => setRateLimited(true),
    });
    if (!analysis.ok) {
      setLastIntakeNotice(analysis.summary);
      return;
    }
    if (analysis.flooded && analysis.confidence >= 0.7 && targetShape) {
      await triggerFloodWithOptionalOnlineRouting({
        id: `fl_photo_${Date.now()}`,
        name: `Photo: ${targetShape.name}`,
        source: 'saved',
        shapeId: targetShape.id,
        polygon: targetShape.polygon,
        createdAtSimSec: simState.simTimeSec,
      });
      setLastIntakeNotice(
        `Photo-to-Reroute (${analysis.source}, conf ${analysis.confidence.toFixed(2)}): ${analysis.summary}`
      );
      return;
    }
    if (analysis.flooded) {
      setLastIntakeNotice(
        `Photo check (${analysis.source}): ${analysis.summary} (confidence ${analysis.confidence.toFixed(2)} < 0.70, no flood injected)`
      );
      return;
    }
    setLastIntakeNotice(
      `Photo check (${analysis.source}): No flooding detected. ${analysis.summary}`
    );
  };

  const routeCount = snapshot ? Object.keys(snapshot.pairs).length : 0;
  const routeProvider = snapshot ? snapshot.provider : null;

  const selectedGdacsEvent =
    scenarioChoice === 'live-andhra' && selectedGdacsId
      ? (liveFeed?.gdacsEvents?.find((ev) => ev.id === selectedGdacsId) ?? null)
      : null;

  const commanderHead = simState.commanderQueue[0] ?? null;
  const srAlert = commanderHead
    ? `Human Commander decision needed for ${commanderHead.truckName}: ${commanderHead.reason}. ` +
      `The safest option (${commanderHead.safestAction}) is applied after 20 seconds.`
    : '';

  const floodCount = simState.activeFloods.length;
  const latestFloodName = simState.activeFloods[floodCount - 1]?.name;
  const srStatus = benchmarkReport
    ? 'Benchmark finished. Results are in the Benchmark tab.'
    : floodCount > 0 && latestFloodName
      ? `Flood zone active: ${latestFloodName}. Routes are being checked.`
      : '';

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
        isLiveMode={scenarioChoice === 'live-andhra'}
        liveRefreshing={liveRefreshing}
        onRefreshLive={() => void handleRefreshLive()}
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
        <section
          aria-label="Map of trucks, Regional Suppliers, relief sites and flood zones"
          className="min-h-[340px] h-full"
        >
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
              gdacsEvents={scenarioChoice === 'live-andhra' ? liveFeed?.gdacsEvents : null}
              selectedGdacsId={selectedGdacsId}
              focusGdacsEvent={selectedGdacsEvent}
              onSelectGdacsEvent={(ev) => setSelectedGdacsId(ev.id)}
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
              liveFeed={scenarioChoice === 'live-andhra' ? liveFeed : null}
              liveRefreshing={liveRefreshing}
              onRefreshLive={() => void handleRefreshLive()}
              selectedGdacsId={selectedGdacsId}
              onSelectGdacsEvent={(ev) => setSelectedGdacsId(ev.id)}
            />
          </ErrorBoundary>
        </div>
      </main>

      <CommanderDock queue={simState.commanderQueue} onResolve={handleCommanderResolve} />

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
            : scenarioChoice === 'live-andhra'
              ? `Live data: Open-Meteo, GloFAS, GDACS, fetched ${
                  liveFeed?.fetchedAt
                    ? new Date(liveFeed.fetchedAt).toISOString().slice(11, 16)
                    : '--:--'
                }`
              : undefined
        }
      />
    </div>
  );
}

export default App;
