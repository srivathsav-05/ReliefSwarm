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

/** Manages scenario selection (scripted Vijayawada, historical Nellore replay, or Live Andhra). */
export function useScenario(params: UseScenarioParams) {
  const {
    stopAutoPlay,
    setBenchmarkReport,
    setLastIntakeNotice,
    setOnlineMode,
    setLiveWeatherEnabled,
    setSimState,
    setSnapshot,
    setRoutesStatus,
    setActiveTab,
    setLiveFeed,
    setLiveStatusText,
    loadLiveAndhraFeed,
    snapshotRef,
    weatherRef,
    vijayawadaSnapshotRef,
    vijayawadaWeatherRef,
  } = params;

  const [scenarioChoice, setScenarioChoice] = useState<ScenarioChoiceId>('vijayawada-scripted');
  const [activeScenario, setActiveScenario] = useState<ScenarioPack | null>(null);
  const [eventPickerOpen, setEventPickerOpen] = useState(true);
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [selectedGdacsId, setSelectedGdacsId] = useState<string | null>(null);

  const handleSelectScenario = async (choice: ScenarioChoiceId) => {
    stopAutoPlay();
    setBenchmarkReport(null);
    setLastIntakeNotice(null);
    setSelectedGdacsId(null);

    if (choice === 'vijayawada-scripted' || choice === 'live-andhra') {
      setScenarioChoice(choice);
      setActiveScenario(null);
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
