import { useCallback } from 'react';
import type { useAutoPlay } from '../hooks/useAutoPlay';
import type { useBenchmarkWorker } from '../hooks/useBenchmarkWorker';
import type { useCommander } from '../hooks/useCommander';
import type { useIntake } from '../hooks/useIntake';
import type { useLiveHazards } from '../hooks/useLiveHazards';
import type { useScenario } from '../hooks/useScenario';
import type { useSimulationLoop } from '../hooks/useSimulationLoop';
import { ErrorBoundary } from './ErrorBoundary';
import { MapView } from './MapView';
import { RightPanel, type PanelTab } from './RightPanel';

interface AppWorkspaceProps {
  loop: ReturnType<typeof useSimulationLoop>;
  onlineMode: boolean;
  rateLimited: boolean;
  liveWeatherEnabled: boolean;
  setLiveWeatherEnabled: (fn: (v: boolean) => boolean) => void;
  injectFloodOpen: boolean;
  setInjectFloodOpen: (v: boolean) => void;
  activeTab: PanelTab;
  setActiveTab: (t: PanelTab) => void;
  scenario: ReturnType<typeof useScenario>;
  live: ReturnType<typeof useLiveHazards>;
  intake: ReturnType<typeof useIntake>;
  commander: ReturnType<typeof useCommander>;
  benchmark: ReturnType<typeof useBenchmarkWorker>;
  autoPlay: ReturnType<typeof useAutoPlay>;
  liveNextUpdateSec?: number | null;
}

const AP_OVERVIEW_CENTER: [number, number] = [15.9129, 79.74];
const AP_OVERVIEW_ZOOM = 7;

function buildMapProps(
  props: AppWorkspaceProps,
  onSelectGdacsEvent: (ev: { id: string }) => void,
  onCloseInjectFlood: () => void
) {
  const { loop, onlineMode, liveWeatherEnabled, injectFloodOpen, scenario, live, commander } =
    props;
  const isLiveMode = scenario.scenarioChoice === 'live-andhra';
  const focusGdacsEvent =
    isLiveMode && scenario.selectedGdacsId
      ? (live.liveFeed?.gdacsEvents?.find((ev) => ev.id === scenario.selectedGdacsId) ?? null)
      : null;
  const weatherSourceLabel =
    liveWeatherEnabled && onlineMode
      ? 'Rainfall: Live (Open-Meteo current)'
      : loop.simState.weatherSourceLabel;
  return {
    suppliers: loop.simState.suppliers,
    sites: loop.simState.sites,
    orders: loop.simState.orders,
    trucks: loop.simState.trucks,
    activeFloods: loop.simState.activeFloods,
    weatherReadings: loop.simState.weatherReadings,
    weatherSourceLabel,
    onlineMode,
    injectFloodOpen,
    mapCenter: isLiveMode ? AP_OVERVIEW_CENTER : scenario.activeScenario?.mapCenter,
    mapZoom: isLiveMode ? AP_OVERVIEW_ZOOM : scenario.activeScenario?.mapZoom,
    floodShapes: scenario.activeScenario?.floodShapes,
    gdacsEvents: isLiveMode ? live.liveFeed?.gdacsEvents : null,
    selectedGdacsId: scenario.selectedGdacsId,
    focusGdacsEvent,
    onSelectGdacsEvent,
    onCloseInjectFlood,
    onInjectSavedFlood: commander.handleInjectSavedFlood,
    onInjectDrawnFlood: commander.handleInjectDrawnFlood,
    onClearFloods: commander.handleClearFloods,
  };
}

function buildPanelProps(
  props: AppWorkspaceProps,
  onSelectGdacsEvent: (ev: { id: string }) => void,
  onToggleLiveWeather: () => void,
  onRefreshLive: () => void
) {
  const {
    loop,
    onlineMode,
    rateLimited,
    liveWeatherEnabled,
    activeTab,
    setActiveTab,
    scenario,
    live,
    intake,
    benchmark,
    autoPlay,
  } = props;
  const isLiveMode = scenario.scenarioChoice === 'live-andhra';
  return {
    state: loop.simState,
    onlineMode: onlineMode && !rateLimited,
    liveWeatherEnabled,
    onToggleLiveWeather,
    onSubmitNeed: intake.handleSubmitNeed,
    lastIntakeNotice: intake.lastIntakeNotice,
    benchmarkReport: benchmark.benchmarkReport,
    benchmarkRunning: benchmark.benchmarkRunning,
    benchmarkProgress: benchmark.benchmarkProgress,
    onRunBenchmark: benchmark.executeBenchmark,
    activeTab,
    onTabChange: setActiveTab,
    autoPlayStage: autoPlay.autoPlayStage,
    dataSources: scenario.activeScenario?.dataSources,
    dischargeTimeline: scenario.activeScenario?.dischargeTimeline,
    onSubmitVoiceAudio: intake.handleSubmitVoiceAudio,
    onSubmitFloodPhoto: intake.handleSubmitFloodPhoto,
    liveStatusText: live.liveStatusText,
    liveFeed: isLiveMode ? live.liveFeed : null,
    isLiveMode,
    liveRefreshing: live.liveRefreshing,
    liveNextUpdateSec: isLiveMode ? (props.liveNextUpdateSec ?? null) : null,
    onRefreshLive,
    selectedGdacsId: scenario.selectedGdacsId,
    onSelectGdacsEvent,
    gpsNotice: props.commander.gpsNotice,
    onDismissGpsNotice: props.commander.clearGpsNotice,
  };
}

export function AppWorkspace(props: AppWorkspaceProps) {
  const { setSelectedGdacsId, handleRefreshLive } = props.scenario;
  const { setInjectFloodOpen, setLiveWeatherEnabled } = props;
  const onSelectGdacsEvent = useCallback(
    (ev: { id: string }) => setSelectedGdacsId(ev.id),
    [setSelectedGdacsId]
  );
  const onCloseInjectFlood = useCallback(() => setInjectFloodOpen(false), [setInjectFloodOpen]);
  const onToggleLiveWeather = useCallback(
    () => setLiveWeatherEnabled((v) => !v),
    [setLiveWeatherEnabled]
  );
  const onRefreshLive = useCallback(() => void handleRefreshLive(), [handleRefreshLive]);

  return (
    <main
      aria-label="Relief operations"
      className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[65fr_35fr]"
    >
      <section
        aria-label="Map of trucks, Regional Suppliers, relief sites and flood zones"
        className="min-h-[340px] h-full"
      >
        <ErrorBoundary label="Map View">
          <MapView {...buildMapProps(props, onSelectGdacsEvent, onCloseInjectFlood)} />
        </ErrorBoundary>
      </section>
      <div className="min-h-0 h-full overflow-hidden">
        <ErrorBoundary label="Operations Panel">
          <RightPanel
            {...buildPanelProps(props, onSelectGdacsEvent, onToggleLiveWeather, onRefreshLive)}
          />
        </ErrorBoundary>
      </div>
    </main>
  );
}
