import { useEffect, useRef, useState } from 'react';
import { CommanderDock } from './components/CommanderDock';
import { ErrorBoundary } from './components/ErrorBoundary';
import { EventPickerModal } from './components/EventPickerModal';
import { FooterBar } from './components/FooterBar';
import { MapView } from './components/MapView';
import { RightPanel, type PanelTab } from './components/RightPanel';
import { TopBar } from './components/TopBar';
import { createInitialSimulationState } from './engine/simulator';
import { useAutoPlay } from './hooks/useAutoPlay';
import { useBenchmarkWorker } from './hooks/useBenchmarkWorker';
import { useCommander } from './hooks/useCommander';
import { useIntake } from './hooks/useIntake';
import { useLiveHazards } from './hooks/useLiveHazards';
import { useScenario } from './hooks/useScenario';
import { useSimulationLoop } from './hooks/useSimulationLoop';
import type { ScenarioPack, WeatherHazardReading } from './types/domain';

export function App() {
  const [onlineMode, setOnlineMode] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [liveWeatherEnabled, setLiveWeatherEnabled] = useState(false);
  const [injectFloodOpen, setInjectFloodOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PanelTab>('overview');
  const activeScenarioRef = useRef<ScenarioPack | null>(null);
  const liveWeatherBridgeRef = useRef<WeatherHazardReading[] | null>(null);
  const executeBenchmarkRef = useRef<() => void>(() => undefined);

  const {
    autoPlayActive,
    setAutoPlayActive,
    autoPlayStage,
    setAutoPlayStage,
    stopAutoPlay,
    advanceAutoPlayOnTick,
  } = useAutoPlay();

  const loop = useSimulationLoop({
    onlineMode,
    liveWeatherEnabled,
    liveWeatherRef: liveWeatherBridgeRef,
    activeScenarioRef,
    executeBenchmark: () => executeBenchmarkRef.current(),
    advanceAutoPlayOnTick,
    stopAutoPlay,
  });

  const {
    benchmarkReport,
    setBenchmarkReport,
    benchmarkRunning,
    benchmarkProgress,
    executeBenchmark,
  } = useBenchmarkWorker({
    snapshotRef: loop.snapshotRef,
    weatherRef: loop.weatherRef,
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
    weatherRef: loop.weatherRef,
  });

  useEffect(() => {
    executeBenchmarkRef.current = executeBenchmark;
  }, [executeBenchmark]);

  useEffect(() => {
    liveWeatherBridgeRef.current = liveWeatherRef.current;
  }, [liveFeed, liveWeatherRef]);

  const commander = useCommander({
    simState: loop.simState,
    setSimState: loop.setSimState,
    onlineMode,
    rateLimited,
    setRateLimited,
    activeScenarioRef,
    snapshotRef: loop.snapshotRef,
    geminiCacheRef: loop.geminiCacheRef,
  });

  const intake = useIntake({
    simState: loop.simState,
    setSimState: loop.setSimState,
    onlineMode,
    rateLimited,
    setRateLimited,
    activeScenarioRef,
    geminiCacheRef: loop.geminiCacheRef,
    triggerFloodWithOptionalOnlineRouting: commander.triggerFloodWithOptionalOnlineRouting,
  });

  const scenario = useScenario({
    stopAutoPlay,
    setBenchmarkReport,
    setLastIntakeNotice: intake.setLastIntakeNotice,
    setOnlineMode,
    setLiveWeatherEnabled,
    setSimState: loop.setSimState,
    setSnapshot: loop.setSnapshot,
    setRoutesStatus: loop.setRoutesStatus,
    setActiveTab,
    setLiveFeed,
    setLiveStatusText,
    loadLiveAndhraFeed,
    snapshotRef: loop.snapshotRef,
    weatherRef: loop.weatherRef,
    vijayawadaSnapshotRef: loop.vijayawadaSnapshotRef,
    vijayawadaWeatherRef: loop.vijayawadaWeatherRef,
  });

  useEffect(() => {
    activeScenarioRef.current = scenario.activeScenario;
  }, [scenario.activeScenario]);

  const handleResetAll = () => {
    loop.handleReset();
    intake.setLastIntakeNotice(null);
  };

  const handleToggleAutoPlay = () => {
    if (loop.routesStatus !== 'ready') return;
    if (autoPlayActive) {
      stopAutoPlay();
      return;
    }
    const fresh = createInitialSimulationState(activeScenarioRef.current ?? undefined);
    fresh.runState = 'running';
    fresh.speedMultiplier = 5;
    loop.setSimState(fresh);
    setActiveTab('overview');
    setAutoPlayActive(true);
    setAutoPlayStage(
      'Auto-Play: Wave 1 & GGH Hospital vs Benz Circle Depot -> Waiting for demo flood'
    );
  };

  const routeCount = loop.snapshot ? Object.keys(loop.snapshot.pairs).length : 0;
  const routeProvider = loop.snapshot ? loop.snapshot.provider : null;
  const selectedGdacsEvent =
    scenario.scenarioChoice === 'live-andhra' && scenario.selectedGdacsId
      ? (liveFeed?.gdacsEvents?.find((ev) => ev.id === scenario.selectedGdacsId) ?? null)
      : null;

  const commanderHead = loop.simState.commanderQueue[0] ?? null;
  const srAlert = commanderHead
    ? `Human Commander decision needed for ${commanderHead.truckName}: ${commanderHead.reason}. The safest option (${commanderHead.safestAction}) is applied after 20 seconds.`
    : '';
  const floodCount = loop.simState.activeFloods.length;
  const latestFloodName = loop.simState.activeFloods[floodCount - 1]?.name;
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
        runState={loop.simState.runState}
        simTimeSec={loop.simState.simTimeSec}
        speedMultiplier={loop.simState.speedMultiplier}
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={loop.routesStatus}
        onlineMode={onlineMode}
        rateLimited={rateLimited}
        injectFloodOpen={injectFloodOpen}
        autoPlayActive={autoPlayActive}
        benchmarkRunning={benchmarkRunning}
        benchmarkProgress={benchmarkProgress}
        scenarioLabel={
          scenario.activeScenario
            ? 'Nellore (Replay 2023)'
            : scenario.scenarioChoice === 'live-andhra'
              ? 'Live: Andhra Hazards'
              : 'Vijayawada (Simulated)'
        }
        isLiveMode={scenario.scenarioChoice === 'live-andhra'}
        liveRefreshing={liveRefreshing}
        onRefreshLive={() => void scenario.handleRefreshLive()}
        onOpenEventPicker={() => scenario.setEventPickerOpen(true)}
        onStartPause={loop.handleStartPause}
        onReset={handleResetAll}
        onSpeedChange={loop.handleSpeedChange}
        onToggleOnline={() => {
          setOnlineMode((v) => !v);
          setRateLimited(false);
        }}
        onToggleInjectFlood={() => setInjectFloodOpen((v) => !v)}
        onGpsDropout={commander.handleGpsDropout}
        onRunBenchmark={executeBenchmark}
        onToggleAutoPlay={handleToggleAutoPlay}
      />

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
              suppliers={loop.simState.suppliers}
              sites={loop.simState.sites}
              orders={loop.simState.orders}
              trucks={loop.simState.trucks}
              activeFloods={loop.simState.activeFloods}
              weatherReadings={loop.simState.weatherReadings}
              weatherSourceLabel={
                liveWeatherEnabled && onlineMode
                  ? 'Rainfall: Live (Open-Meteo current)'
                  : loop.simState.weatherSourceLabel
              }
              onlineMode={onlineMode}
              injectFloodOpen={injectFloodOpen}
              mapCenter={scenario.activeScenario?.mapCenter}
              mapZoom={scenario.activeScenario?.mapZoom}
              floodShapes={scenario.activeScenario?.floodShapes}
              gdacsEvents={scenario.scenarioChoice === 'live-andhra' ? liveFeed?.gdacsEvents : null}
              selectedGdacsId={scenario.selectedGdacsId}
              focusGdacsEvent={selectedGdacsEvent}
              onSelectGdacsEvent={(ev) => scenario.setSelectedGdacsId(ev.id)}
              onCloseInjectFlood={() => setInjectFloodOpen(false)}
              onInjectSavedFlood={commander.handleInjectSavedFlood}
              onInjectDrawnFlood={commander.handleInjectDrawnFlood}
              onClearFloods={commander.handleClearFloods}
            />
          </ErrorBoundary>
        </section>
        <div className="min-h-0 h-full overflow-hidden">
          <ErrorBoundary label="Operations Panel">
            <RightPanel
              state={loop.simState}
              onlineMode={onlineMode && !rateLimited}
              liveWeatherEnabled={liveWeatherEnabled}
              onToggleLiveWeather={() => setLiveWeatherEnabled((v) => !v)}
              onSubmitNeed={intake.handleSubmitNeed}
              lastIntakeNotice={intake.lastIntakeNotice}
              benchmarkReport={benchmarkReport}
              benchmarkRunning={benchmarkRunning}
              benchmarkProgress={benchmarkProgress}
              onRunBenchmark={executeBenchmark}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              autoPlayStage={autoPlayStage}
              dataSources={scenario.activeScenario?.dataSources}
              dischargeTimeline={scenario.activeScenario?.dischargeTimeline}
              onSubmitVoiceAudio={intake.handleSubmitVoiceAudio}
              onSubmitFloodPhoto={intake.handleSubmitFloodPhoto}
              liveStatusText={liveStatusText}
              liveFeed={scenario.scenarioChoice === 'live-andhra' ? liveFeed : null}
              liveRefreshing={liveRefreshing}
              onRefreshLive={() => void scenario.handleRefreshLive()}
              selectedGdacsId={scenario.selectedGdacsId}
              onSelectGdacsEvent={(ev) => scenario.setSelectedGdacsId(ev.id)}
            />
          </ErrorBoundary>
        </div>
      </main>

      <CommanderDock
        queue={loop.simState.commanderQueue}
        onResolve={commander.handleCommanderResolve}
      />

      <EventPickerModal
        open={scenario.eventPickerOpen}
        currentChoice={scenario.scenarioChoice}
        loadingReplay={scenario.loadingReplay}
        onSelect={(choice) => void scenario.handleSelectScenario(choice)}
        onClose={() => scenario.setEventPickerOpen(false)}
      />

      <FooterBar
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={loop.routesStatus}
        onlineMode={onlineMode}
        rateLimited={rateLimited}
        scenarioFooterText={
          scenario.activeScenario
            ? 'Census 2011 + Open-Meteo (2023) + GloFAS + OSM Overpass | Fleet & stock: Simulated'
            : scenario.scenarioChoice === 'live-andhra'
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
