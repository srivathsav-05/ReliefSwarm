import { useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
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

async function loadVijayawadaOrLive(params: {
  choice: 'vijayawada-scripted' | 'live-andhra';
  snapshotRef: MutableRefObject<RouteSnapshot | null>;
  weatherRef: MutableRefObject<WeatherSnapshot | null>;
  vijayawadaSnapshotRef: MutableRefObject<RouteSnapshot | null>;
  vijayawadaWeatherRef: MutableRefObject<WeatherSnapshot | null>;
  loadLiveAndhraFeed: UseScenarioParams['loadLiveAndhraFeed'];
  setSnapshot: Dispatch<SetStateAction<RouteSnapshot | null>>;
  setRoutesStatus: Dispatch<SetStateAction<'loading' | 'ready' | 'error'>>;
  setOnlineMode: (v: boolean) => void;
  setLiveWeatherEnabled: (v: boolean) => void;
  setLoadingReplay: (v: boolean) => void;
  setLiveFeed: (feed: LiveHazardsFeed | null) => void;
  setLiveStatusText: (msg: string | null) => void;
  setScenarioChoice: (c: ScenarioChoiceId) => void;
  setActiveScenario: (s: ScenarioPack | null) => void;
  setSimState: Dispatch<SetStateAction<SimulationState>>;
  setEventPickerOpen: (v: boolean) => void;
}) {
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
    params.setOnlineMode(true);
    params.setLiveWeatherEnabled(true);
    const pts = (params.vijayawadaWeatherRef.current?.points ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
    }));
    params.setLoadingReplay(true);
    try {
      const live = await params.loadLiveAndhraFeed(pts);
      const activeRain = (live.weatherReadings ?? []).filter((r) => r.precipitationMm > 0);
      if (activeRain.length > 0) fresh.weatherReadings = activeRain;
      fresh.weatherSourceLabel = buildLiveSourceLabel(live);
    } finally {
      params.setLoadingReplay(false);
    }
  } else {
    params.setOnlineMode(false);
    params.setLiveWeatherEnabled(false);
    params.setLiveFeed(null);
    params.setLiveStatusText(null);
  }
  params.setSimState(fresh);
  params.setEventPickerOpen(false);
}

/** Manages scenario selection (scripted Vijayawada, historical Nellore replay, or Live Andhra). */
export function useScenario(params: UseScenarioParams) {
  const [scenarioChoice, setScenarioChoice] = useState<ScenarioChoiceId>('vijayawada-scripted');
  const [activeScenario, setActiveScenario] = useState<ScenarioPack | null>(null);
  const [eventPickerOpen, setEventPickerOpen] = useState(false);
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [selectedGdacsId, setSelectedGdacsId] = useState<string | null>(null);

  const handleRefreshLive = async () => {
    setSelectedGdacsId(null);
    const pts = (params.vijayawadaWeatherRef.current?.points ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
    }));
    const live = await params.loadLiveAndhraFeed(pts);
    params.setSimState((prev) => ({
      ...prev,
      weatherReadings: live.weatherReadings ?? prev.weatherReadings,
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
      await loadVijayawadaOrLive({
        ...params,
        choice,
        setLoadingReplay,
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
