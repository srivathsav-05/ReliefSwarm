import { useEffect, useRef, useState } from 'react';
import { AppWorkspace } from './components/AppWorkspace';
import { CommanderDock } from './components/CommanderDock';
import { EventPickerModal, type ScenarioChoiceId } from './components/EventPickerModal';
import { FooterBar } from './components/FooterBar';
import { type PanelTab } from './components/RightPanel';
import { TopBar } from './components/TopBar';
import { WelcomeModal } from './components/WelcomeModal';
import { createInitialSimulationState } from './engine/simulator';
import { useAutoPlay } from './hooks/useAutoPlay';
import { useBenchmarkWorker } from './hooks/useBenchmarkWorker';
import { useCommander } from './hooks/useCommander';
import { useIntake } from './hooks/useIntake';
import { useLiveAutoRefresh, useLiveHazards } from './hooks/useLiveHazards';
import { useScenario } from './hooks/useScenario';
import { useSimulationLoop } from './hooks/useSimulationLoop';
import type { ScenarioPack, WeatherHazardReading } from './types/domain';

function buildScenarioLabel(activeScenario: ScenarioPack | null, choice: ScenarioChoiceId): string {
  if (activeScenario) return 'Nellore (Replay 2023)';
  return choice === 'live-andhra' ? 'Live: Andhra Hazards' : 'Vijayawada (Simulated)';
}

function formatIstHhMm(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function buildScenarioFooterText(
  activeScenario: ScenarioPack | null,
  choice: ScenarioChoiceId,
  fetchedAt?: string
): string | undefined {
  if (activeScenario) {
    return 'Census 2011 + Open-Meteo (2023) + GloFAS + OSM Overpass | Fleet & stock: Simulated';
  }
  if (choice === 'live-andhra') {
    const hhmm = fetchedAt ? formatIstHhMm(fetchedAt) : '--:--';
    return `Live data: Open-Meteo, GloFAS, GDACS, fetched ${hhmm} IST`;
  }
  return undefined;
}

function buildScreenReaderTexts(
  commanderHead: ReturnType<typeof createInitialSimulationState>['commanderQueue'][number] | null,
  benchmarkDone: boolean,
  activeFloods: ReturnType<typeof createInitialSimulationState>['activeFloods']
) {
  const srAlert = commanderHead
    ? `Human Commander decision needed for ${commanderHead.truckName}: ${commanderHead.reason}. The safest option (${commanderHead.safestAction}) is applied after 20 seconds.`
    : '';
  const latestFloodName = activeFloods[activeFloods.length - 1]?.name;
  const srStatus = benchmarkDone
    ? 'Benchmark finished. Results are in the Benchmark tab.'
    : latestFloodName
      ? `Flood zone active: ${latestFloodName}. Routes are being checked.`
      : '';
  return { srAlert, srStatus };
}

function useAppCoreHooks() {
  const [onlineMode, setOnlineMode] = useState(false);
  const [rateLimited, setRateLimited] = useState(false);
  const [liveWeatherEnabled, setLiveWeatherEnabled] = useState(false);
  const [injectFloodOpen, setInjectFloodOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PanelTab>('overview');
  const activeScenarioRef = useRef<ScenarioPack | null>(null);
  const isLiveModeRef = useRef(false);
  const liveWeatherBridgeRef = useRef<WeatherHazardReading[] | null>(null);
  const executeBenchmarkRef = useRef<() => void>(() => undefined);

  const autoPlay = useAutoPlay();
  const loop = useSimulationLoop({
    onlineMode,
    liveWeatherEnabled,
    liveWeatherRef: liveWeatherBridgeRef,
    activeScenarioRef,
    isLiveModeRef,
    executeBenchmark: () => executeBenchmarkRef.current(),
    advanceAutoPlayOnTick: autoPlay.advanceAutoPlayOnTick,
    stopAutoPlay: autoPlay.stopAutoPlay,
  });
  const benchmark = useBenchmarkWorker({
    snapshotRef: loop.snapshotRef,
    weatherRef: loop.weatherRef,
    activeScenarioRef,
    setActiveTab,
  });
  const live = useLiveHazards({ onlineMode, liveWeatherEnabled, weatherRef: loop.weatherRef });
  useEffect(() => {
    executeBenchmarkRef.current = benchmark.executeBenchmark;
  }, [benchmark.executeBenchmark]);
  useEffect(() => {
    liveWeatherBridgeRef.current = live.liveWeatherRef.current;
  }, [live.liveFeed, live.liveWeatherRef]);

  return {
    onlineMode,
    setOnlineMode,
    rateLimited,
    setRateLimited,
    liveWeatherEnabled,
    setLiveWeatherEnabled,
    injectFloodOpen,
    setInjectFloodOpen,
    activeTab,
    setActiveTab,
    activeScenarioRef,
    isLiveModeRef,
    autoPlay,
    loop,
    benchmark,
    live,
  };
}

function useAppOrchestration() {
  const core = useAppCoreHooks();
  const {
    loop,
    benchmark,
    live,
    autoPlay,
    onlineMode,
    rateLimited,
    activeScenarioRef,
    isLiveModeRef,
  } = core;

  const commander = useCommander({
    simState: loop.simState,
    setSimState: loop.setSimState,
    onlineMode,
    rateLimited,
    setRateLimited: core.setRateLimited,
    activeScenarioRef,
    snapshotRef: loop.snapshotRef,
    geminiCacheRef: loop.geminiCacheRef,
  });
  const intake = useIntake({
    simState: loop.simState,
    setSimState: loop.setSimState,
    onlineMode,
    rateLimited,
    setRateLimited: core.setRateLimited,
    activeScenarioRef,
    geminiCacheRef: loop.geminiCacheRef,
    triggerFloodWithOptionalOnlineRouting: commander.triggerFloodWithOptionalOnlineRouting,
  });
  const scenario = useScenario({
    stopAutoPlay: autoPlay.stopAutoPlay,
    setBenchmarkReport: benchmark.setBenchmarkReport,
    setLastIntakeNotice: intake.setLastIntakeNotice,
    setOnlineMode: core.setOnlineMode,
    setLiveWeatherEnabled: core.setLiveWeatherEnabled,
    setSimState: loop.setSimState,
    setSnapshot: loop.setSnapshot,
    setRoutesStatus: loop.setRoutesStatus,
    setActiveTab: core.setActiveTab,
    setLiveFeed: live.setLiveFeed,
    setLiveStatusText: live.setLiveStatusText,
    loadLiveAndhraFeed: live.loadLiveAndhraFeed,
    snapshotRef: loop.snapshotRef,
    weatherRef: loop.weatherRef,
    vijayawadaSnapshotRef: loop.vijayawadaSnapshotRef,
    vijayawadaWeatherRef: loop.vijayawadaWeatherRef,
  });
  useEffect(() => {
    activeScenarioRef.current = scenario.activeScenario;
  }, [scenario.activeScenario, activeScenarioRef]);
  useEffect(() => {
    isLiveModeRef.current = scenario.scenarioChoice === 'live-andhra';
  }, [scenario.scenarioChoice, isLiveModeRef]);

  const liveNextUpdateSec = useLiveAutoRefresh(
    scenario.scenarioChoice === 'live-andhra',
    live.liveRefreshing,
    live.liveFeed?.fetchedAt,
    () => void scenario.handleRefreshLive()
  );

  const handleToggleAutoPlay = () => {
    if (loop.routesStatus !== 'ready') return;
    if (autoPlay.autoPlayActive) return autoPlay.stopAutoPlay();
    const fresh = createInitialSimulationState(activeScenarioRef.current ?? undefined);
    fresh.runState = 'running';
    fresh.speedMultiplier = 5;
    loop.setSimState(fresh);
    core.setActiveTab('overview');
    autoPlay.setAutoPlayActive(true);
    autoPlay.setAutoPlayStage(
      'Auto-Play: Wave 1 & GGH Hospital vs Benz Circle Depot -> Waiting for demo flood'
    );
  };

  return { ...core, commander, intake, scenario, liveNextUpdateSec, handleToggleAutoPlay };
}

function buildTopBarProps(app: ReturnType<typeof useAppOrchestration>) {
  const routeCount = app.loop.snapshot ? Object.keys(app.loop.snapshot.pairs).length : 0;
  const routeProvider = app.loop.snapshot ? app.loop.snapshot.provider : null;
  return {
    runState: app.loop.simState.runState,
    simTimeSec: app.loop.simState.simTimeSec,
    speedMultiplier: app.loop.simState.speedMultiplier,
    routeCount,
    routeProvider,
    routesStatus: app.loop.routesStatus,
    onlineMode: app.onlineMode,
    rateLimited: app.rateLimited,
    injectFloodOpen: app.injectFloodOpen,
    autoPlayActive: app.autoPlay.autoPlayActive,
    benchmarkRunning: app.benchmark.benchmarkRunning,
    benchmarkProgress: app.benchmark.benchmarkProgress,
    scenarioLabel: buildScenarioLabel(app.scenario.activeScenario, app.scenario.scenarioChoice),
    isLiveMode: app.scenario.scenarioChoice === 'live-andhra',
    liveRefreshing: app.live.liveRefreshing,
    onRefreshLive: () => void app.scenario.handleRefreshLive(),
    onOpenEventPicker: () => app.scenario.setEventPickerOpen(true),
    onStartPause: app.loop.handleStartPause,
    onReset: () => {
      app.loop.handleReset();
      app.intake.setLastIntakeNotice(null);
    },
    onSpeedChange: app.loop.handleSpeedChange,
    onToggleOnline: () => {
      app.setOnlineMode((v) => !v);
      app.setRateLimited(false);
    },
    onToggleInjectFlood: () => app.setInjectFloodOpen((v) => !v),
    onGpsDropout: app.commander.handleGpsDropout,
    onRunBenchmark: app.benchmark.executeBenchmark,
    onToggleAutoPlay: app.handleToggleAutoPlay,
  };
}

function useWelcomeDialogState() {
  const [welcomeOpen, setWelcomeOpen] = useState(() => {
    try {
      return window.sessionStorage.getItem('reliefswarm_welcome_seen') !== '1';
    } catch {
      return true;
    }
  });
  const dismissWelcome = () => {
    try {
      window.sessionStorage.setItem('reliefswarm_welcome_seen', '1');
    } catch {
      // Ignore storage errors in restricted environments
    }
    setWelcomeOpen(false);
  };
  return { welcomeOpen, dismissWelcome };
}

export function App() {
  const app = useAppOrchestration();
  const { welcomeOpen, dismissWelcome } = useWelcomeDialogState();
  const routeCount = app.loop.snapshot ? Object.keys(app.loop.snapshot.pairs).length : 0;
  const routeProvider = app.loop.snapshot ? app.loop.snapshot.provider : null;
  const { srAlert, srStatus } = buildScreenReaderTexts(
    app.loop.simState.commanderQueue[0] ?? null,
    Boolean(app.benchmark.benchmarkReport),
    app.loop.simState.activeFloods
  );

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
      <TopBar {...buildTopBarProps(app)} />
      <AppWorkspace
        loop={app.loop}
        onlineMode={app.onlineMode}
        rateLimited={app.rateLimited}
        liveWeatherEnabled={app.liveWeatherEnabled}
        setLiveWeatherEnabled={app.setLiveWeatherEnabled}
        injectFloodOpen={app.injectFloodOpen}
        setInjectFloodOpen={app.setInjectFloodOpen}
        activeTab={app.activeTab}
        setActiveTab={app.setActiveTab}
        scenario={app.scenario}
        live={app.live}
        intake={app.intake}
        commander={app.commander}
        benchmark={app.benchmark}
        autoPlay={app.autoPlay}
        liveNextUpdateSec={app.liveNextUpdateSec}
      />
      <CommanderDock
        queue={app.loop.simState.commanderQueue}
        onResolve={app.commander.handleCommanderResolve}
      />
      <EventPickerModal
        open={app.scenario.eventPickerOpen}
        currentChoice={app.scenario.scenarioChoice}
        loadingReplay={app.scenario.loadingReplay}
        onSelect={(choice) => void app.scenario.handleSelectScenario(choice)}
        onClose={() => app.scenario.setEventPickerOpen(false)}
      />
      <WelcomeModal
        open={welcomeOpen}
        onExploreManually={dismissWelcome}
        onStartGuidedDemo={() => {
          dismissWelcome();
          app.handleToggleAutoPlay();
        }}
      />
      <FooterBar
        routeCount={routeCount}
        routeProvider={routeProvider}
        routesStatus={app.loop.routesStatus}
        onlineMode={app.onlineMode}
        rateLimited={app.rateLimited}
        scenarioFooterText={buildScenarioFooterText(
          app.scenario.activeScenario,
          app.scenario.scenarioChoice,
          app.live.liveFeed?.fetchedAt
        )}
      />
    </div>
  );
}

export default App;
