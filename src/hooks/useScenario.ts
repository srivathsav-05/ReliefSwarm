import { useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { ScenarioChoiceId } from '../components/EventPickerModal';
import type { PanelTab } from '../components/RightPanel';
import type { LiveHazardsFeed } from '../engine/liveHazards';
import { createInitialSimulationState } from '../engine/simulator';
import type {
  RouteSnapshot,
  ScenarioPack,
  SimulationState,
  WeatherSnapshot,
} from '../types/domain';

interface UseScenarioParams {
  stopAutoPlay: () => void;
  setBenchmarkReport: (r: null) => void;
  setLastIntakeNotice: (msg: string | null) => void;
  setOnlineMode: (v: boolean) => void;
  setLiveWeatherEnabled: (v: boolean) => void;
  setSimState: Dispatch<SetStateAction<SimulationState>>;
  setSnapshot: Dispatch<SetStateAction<RouteSnapshot | null>>;
  setRoutesStatus: Dispatch<SetStateAction<'loading' | 'ready' | 'error'>>;
  setActiveTab: (tab: PanelTab) => void;
  setLiveFeed: (feed: LiveHazardsFeed | null) => void;
  setLiveStatusText: (msg: string | null) => void;
  loadLiveAndhraFeed: (
    points: Array<{ id: string; name: string; lat: number; lng: number }>
  ) => Promise<LiveHazardsFeed>;
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
  vijayawadaSnapshotRef: MutableRefObject<RouteSnapshot | null>;
  vijayawadaWeatherRef: MutableRefObject<WeatherSnapshot | null>;
}

function buildLiveSourceLabel(live: LiveHazardsFeed): string {
  const dischargeLabel =
    live.riverDischargeM3s !== null ? `${live.riverDischargeM3s} m3/s` : 'unavailable';
  const gdacsLabel = live.gdacsEvents !== null ? String(live.gdacsEvents.length) : 'unavailable';
  return `Live: Open-Meteo + GloFAS (${dischargeLabel}) + GDACS (${gdacsLabel})`;
}

async function fetchReplayPack(choice: ScenarioChoiceId): Promise<ScenarioPack | null> {
  try {
    const res = await fetch(`/cache/scenarios/${choice}.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as ScenarioPack;
  } catch (err) {
    console.error('Failed to load replay scenario:', err);
    return null;
  }
}

const AP_LIVE_SAMPLE_POINTS = [
  { id: 'ap_vizag', name: 'Visakhapatnam / North Coast', lat: 17.6868, lng: 83.2185 },
  { id: 'ap_vijayawada', name: 'Vijayawada / Central', lat: 16.5062, lng: 80.648 },
  { id: 'ap_nellore', name: 'Nellore / South Coast', lat: 14.4426, lng: 79.9865 },
  { id: 'ap_tirupati', name: 'Tirupati / Southeast', lat: 13.6288, lng: 79.4192 },
  { id: 'ap_kadapa', name: 'Kadapa / Southwest', lat: 14.4673, lng: 78.8242 },
  { id: 'ap_kurnool', name: 'Kurnool / Northwest', lat: 15.8281, lng: 78.0373 },
];

function loadVijayawadaOrLive(params: {
  choice: 'vijayawada-scripted' | 'live-andhra';
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
  vijayawadaSnapshotRef: MutableRefObject<RouteSnapshot | null>;
  vijayawadaWeatherRef: MutableRefObject<WeatherSnapshot | null>;
  scenarioChoiceRef: MutableRefObject<ScenarioChoiceId>;
  loadLiveAndhraFeed: UseScenarioParams['loadLiveAndhraFeed'];
  setSnapshot: Dispatch<SetStateAction<RouteSnapshot | null>>;
  setRoutesStatus: Dispatch<SetStateAction<'loading' | 'ready' | 'error'>>;
  setOnlineMode: (v: boolean) => void;
  setLiveWeatherEnabled: (v: boolean) => void;
  setLiveFeed: (feed: LiveHazardsFeed | null) => void;
  setLiveStatusText: (msg: string | null) => void;
  setScenarioChoice: (c: ScenarioChoiceId) => void;
  setActiveScenario: (s: ScenarioPack | null) => void;
  setSimState: Dispatch<SetStateAction<SimulationState>>;
  setEventPickerOpen: (v: boolean) => void;
}) {
  params.scenarioChoiceRef.current = params.choice;
  params.setScenarioChoice(params.choice);
  params.setActiveScenario(null);
  if (params.vijayawadaSnapshotRef.current) {
    params.snapshotRef.current = params.vijayawadaSnapshotRef.current;
    params.setSnapshot(params.vijayawadaSnapshotRef.current);
    params.setRoutesStatus('ready');
  }
  if (params.vijayawadaWeatherRef.current) {
    params.weatherRef.current = params.vijayawadaWeatherRef.current;
  }
  const fresh = createInitialSimulationState();
  if (params.choice === 'live-andhra') {
    fresh.sites = [];
    fresh.suppliers = [];
    fresh.trucks = [];
    fresh.orders = [];
    fresh.weatherReadings = [];
    fresh.weatherSourceLabel = 'Live (Open-Meteo, GloFAS, GDACS) - fetching...';
    params.setOnlineMode(true);
    params.setLiveWeatherEnabled(true);
    params.setSimState(fresh);
    params.setEventPickerOpen(false);
    void params
      .loadLiveAndhraFeed(AP_LIVE_SAMPLE_POINTS)
      .then((live) => {
        if (params.scenarioChoiceRef.current !== 'live-andhra') return;
        const activeRain = (live.weatherReadings ?? []).filter((r) => r.precipitationMm > 0);
        const label = buildLiveSourceLabel(live);
        params.setSimState((prev) => ({
          ...prev,
          weatherReadings: activeRain,
          weatherSourceLabel: label,
        }));
      })
      .catch(() => undefined);
    return;
  }
  params.setOnlineMode(false);
  params.setLiveWeatherEnabled(false);
  params.setLiveFeed(null);
  params.setLiveStatusText(null);
  params.setSimState(fresh);
  params.setEventPickerOpen(false);
}

/** Manages scenario selection (scripted Vijayawada, historical Nellore replay, or Live Andhra). */
export function useScenario(params: UseScenarioParams) {
  const [scenarioChoice, setScenarioChoice] = useState<ScenarioChoiceId>('vijayawada-scripted');
  const scenarioChoiceRef = useRef<ScenarioChoiceId>('vijayawada-scripted');
  const [activeScenario, setActiveScenario] = useState<ScenarioPack | null>(null);
  const [eventPickerOpen, setEventPickerOpen] = useState(false);
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [selectedGdacsId, setSelectedGdacsId] = useState<string | null>(null);

  const handleRefreshLive = async () => {
    setSelectedGdacsId(null);
    const live = await params.loadLiveAndhraFeed(AP_LIVE_SAMPLE_POINTS);
    const activeRain = (live.weatherReadings ?? []).filter((r) => r.precipitationMm > 0);
    params.setSimState((prev) => ({
      ...prev,
      weatherReadings: activeRain,
      weatherSourceLabel: buildLiveSourceLabel(live),
    }));
  };

  const handleSelectScenario = async (choice: ScenarioChoiceId) => {
    const {
      snapshotRef,
      weatherRef,
      setSnapshot,
      setRoutesStatus,
      setLiveFeed,
      setLiveStatusText,
      setSimState,
      setActiveTab,
    } = params;
    params.stopAutoPlay();
    params.setBenchmarkReport(null);
    params.setLastIntakeNotice(null);
    setSelectedGdacsId(null);
    if (choice === 'vijayawada-scripted' || choice === 'live-andhra') {
      loadVijayawadaOrLive({
        ...params,
        choice,
        scenarioChoiceRef,
        setScenarioChoice,
        setActiveScenario,
        setEventPickerOpen,
      });
      return;
    }
    setLoadingReplay(true);
    const pack = await fetchReplayPack(choice);
    setLoadingReplay(false);
    if (!pack) return;
    params.setOnlineMode(false);
    params.setLiveWeatherEnabled(false);
    scenarioChoiceRef.current = choice;
    setScenarioChoice(choice);
    setActiveScenario(pack);
    snapshotRef.current = pack.routes;
    weatherRef.current = pack.weather;
    setSnapshot(pack.routes);
    setRoutesStatus('ready');
    setLiveFeed(null);
    setLiveStatusText(null);
    setSimState(createInitialSimulationState(pack));
    setActiveTab('data');
    setEventPickerOpen(false);
  };

  return {
    scenarioChoice,
    activeScenario,
    eventPickerOpen,
    setEventPickerOpen,
    loadingReplay,
    selectedGdacsId,
    setSelectedGdacsId,
    handleSelectScenario,
    handleRefreshLive,
  };
}
