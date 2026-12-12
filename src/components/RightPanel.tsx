import { useEffect, useMemo, useRef } from 'react';
import type { BenchmarkReport } from '../engine/benchmark';
import type { LiveGdacsAlert, LiveHazardsFeed } from '../engine/liveHazards';
import type { DischargePoint, ScenarioDataSource, SimulationState } from '../types/domain';
import { AgentFeed } from './panel/AgentFeed';
import { BenchmarkPreview } from './panel/BenchmarkPreview';
import { BenchmarkTab } from './panel/BenchmarkTab';
import { DataTab } from './panel/DataTab';
import { DecisionCard } from './panel/DecisionCard';
import { KpiStrip } from './panel/KpiStrip';
import { LiveHazardsCard } from './panel/LiveHazardsCard';
import { OrdersTab } from './panel/OrdersTab';
import { PanelTabs } from './panel/PanelTabs';
import { ReportNeedForm } from './panel/ReportNeedForm';
import { SuppliersTab } from './panel/SuppliersTab';
import { nextTabForKey, type PanelTab } from './panel/types';
import { WeatherBar } from './panel/WeatherBar';

export { nextTabForKey, type PanelTab };

interface RightPanelProps {
  state: SimulationState;
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  onToggleLiveWeather: () => void;
  onSubmitNeed: (text: string) => Promise<boolean | void>;
  lastIntakeNotice: string | null;
  benchmarkReport: BenchmarkReport | null;
  benchmarkRunning: boolean;
  benchmarkProgress: { completed: number; total: number } | null;
  onRunBenchmark: () => void;
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  autoPlayStage: string | null;
  dataSources?: ScenarioDataSource[];
  dischargeTimeline?: DischargePoint[];
  onSubmitVoiceAudio?: (
    base64Data: string,
    mimeType: string,
    fallbackTranscript?: string
  ) => Promise<{ ok: boolean; transcript?: string } | void>;
  onSubmitFloodPhoto?: (base64Data: string, mimeType: string, fileName: string) => Promise<void>;
  liveStatusText?: string | null;
  liveFeed?: LiveHazardsFeed | null;
  isLiveMode?: boolean;
  liveRefreshing?: boolean;
  liveNextUpdateSec?: number | null;
  onRefreshLive?: () => void;
  selectedGdacsId?: string | null;
  onSelectGdacsEvent?: (ev: LiveGdacsAlert) => void;
  gpsNotice?: string | null;
  onDismissGpsNotice?: () => void;
}

function useResetScrollOnTabChange(
  ref: React.RefObject<HTMLDivElement | null>,
  activeTab: PanelTab
) {
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [ref, activeTab]);
}

function GpsNoticeBanner({
  gpsNotice,
  onDismiss,
}: {
  gpsNotice?: string | null;
  onDismiss?: () => void;
}) {
  if (!gpsNotice) return null;
  return (
    <div
      role="status"
      className="px-grid-2 py-1.5 bg-warning-container border-b border-warning/40 text-[11px] font-mono text-on-warning-container flex items-center justify-between gap-2 shrink-0"
    >
      <span>{gpsNotice}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss GPS dropout notice"
          className="px-1.5 py-0.5 rounded-sm border border-warning/40 hover:bg-surface/40 shrink-0"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

function OverviewTabContent({
  props,
  intakePlaceholder,
}: {
  props: RightPanelProps;
  intakePlaceholder: string;
}) {
  const {
    state,
    onlineMode,
    onSubmitNeed,
    lastIntakeNotice,
    benchmarkReport,
    onTabChange,
    onSubmitVoiceAudio,
    onSubmitFloodPhoto,
    liveStatusText,
    liveFeed,
    liveRefreshing = false,
    onRefreshLive,
    selectedGdacsId = null,
    onSelectGdacsEvent,
  } = props;
  return (
    <>
      {liveFeed && onRefreshLive ? (
        <LiveHazardsCard
          feed={liveFeed}
          refreshing={liveRefreshing}
          onRefresh={onRefreshLive}
          nextUpdateSec={props.liveNextUpdateSec}
          selectedEventId={selectedGdacsId}
          onSelectEvent={onSelectGdacsEvent}
        />
      ) : (
        props.isLiveMode && (
          <div
            role="status"
            className="rounded bg-surface border border-outline p-grid-2 text-[11px] font-mono text-on-surface-muted"
          >
            Live Hazards: Fetching Open-Meteo rainfall, GloFAS discharge, and GDACS alerts...
          </div>
        )
      )}
      {props.isLiveMode ? (
        <div
          role="status"
          className="rounded bg-surface border border-outline px-grid-2 py-2 text-[11px] font-mono text-on-surface-muted leading-relaxed"
        >
          Live Andhra Pradesh Monitor: Watching Open-Meteo, GloFAS, and GDACS across AP. Simulated
          shelters, trucks, and orders are hidden while AP is calm. Switch to Vijayawada (2024) or
          Nellore (2023) in the top bar to run flood dispatch simulations.
        </div>
      ) : (
        <>
          <ReportNeedForm
            onlineMode={onlineMode}
            lastIntakeNotice={lastIntakeNotice}
            liveStatusText={liveStatusText}
            placeholderExample={intakePlaceholder}
            onSubmitNeed={onSubmitNeed}
            onSubmitVoiceAudio={onSubmitVoiceAudio}
            onSubmitFloodPhoto={onSubmitFloodPhoto}
          />
          <DecisionCard decisions={state.decisions} />
          <AgentFeed feed={state.feed} />
          <BenchmarkPreview benchmarkReport={benchmarkReport} onTabChange={onTabChange} />
        </>
      )}
    </>
  );
}

function RightPanelBody(props: RightPanelProps) {
  const {
    state,
    benchmarkReport,
    benchmarkRunning,
    benchmarkProgress,
    onRunBenchmark,
    activeTab,
    dataSources,
    dischargeTimeline,
  } = props;
  const tabPanelRef = useRef<HTMLDivElement | null>(null);
  useResetScrollOnTabChange(tabPanelRef, activeTab);
  const intakePlaceholder = `${state.sites[0]?.name ?? 'Singh Nagar'}, 150 people, water`;
  return (
    <div
      ref={tabPanelRef}
      id="panel-tabpanel"
      role="tabpanel"
      aria-labelledby={`panel-tab-${activeTab}`}
      tabIndex={0}
      className="flex-1 overflow-y-auto p-grid-2 space-y-grid-2"
    >
      {activeTab === 'overview' && (
        <OverviewTabContent props={props} intakePlaceholder={intakePlaceholder} />
      )}
      {activeTab === 'orders' && <OrdersTab orders={state.orders} isLiveMode={props.isLiveMode} />}
      {activeTab === 'suppliers' && <SuppliersTab suppliers={state.suppliers} />}
      {activeTab === 'benchmark' && (
        <BenchmarkTab
          benchmarkReport={benchmarkReport}
          benchmarkRunning={benchmarkRunning}
          benchmarkProgress={benchmarkProgress}
          onRunBenchmark={onRunBenchmark}
        />
      )}
      {activeTab === 'data' && (
        <DataTab
          sites={state.sites}
          weatherSourceLabel={state.weatherSourceLabel}
          dataSources={dataSources}
          dischargeTimeline={dischargeTimeline}
          isLiveMode={props.isLiveMode}
        />
      )}
    </div>
  );
}

export function RightPanel(props: RightPanelProps) {
  const {
    state,
    onlineMode,
    liveWeatherEnabled,
    onToggleLiveWeather,
    activeTab,
    onTabChange,
    autoPlayStage,
  } = props;
  const activeTrucks = useMemo(
    () => state.trucks.filter((t) => t.status !== 'idle').length,
    [state.trucks]
  );
  const deliveredOrders = useMemo(
    () => state.orders.filter((o) => o.status === 'delivered').length,
    [state.orders]
  );
  const autonomyText =
    state.totalDispatches > 0
      ? `${Math.round((state.autonomousDispatches / state.totalDispatches) * 100)}% (${state.autonomousDispatches}/${state.totalDispatches})`
      : '--';
  const peakRain = useMemo(
    () =>
      state.weatherReadings.reduce(
        (max, r) => (r.precipitationMm > max ? r.precipitationMm : max),
        0
      ),
    [state.weatherReadings]
  );

  return (
    <aside
      id="operations-panel"
      tabIndex={-1}
      aria-label="Operations panel"
      className="h-full flex flex-col bg-surface-panel border-l border-outline overflow-hidden"
    >
      <KpiStrip
        activeTrucks={activeTrucks}
        totalTrucks={state.trucks.length}
        deliveredOrders={deliveredOrders}
        totalOrders={state.orders.length}
        autonomyText={autonomyText}
      />
      {autoPlayStage && (
        <div
          role="status"
          className="px-grid-2 py-1.5 bg-primary-container border-b border-primary/40 text-[11px] font-mono text-on-primary-container shrink-0"
        >
          {autoPlayStage}
        </div>
      )}
      <GpsNoticeBanner gpsNotice={props.gpsNotice} onDismiss={props.onDismissGpsNotice} />
      <WeatherBar
        onlineMode={onlineMode}
        liveWeatherEnabled={liveWeatherEnabled}
        weatherSourceLabel={state.weatherSourceLabel}
        peakRain={peakRain}
        onToggleLiveWeather={onToggleLiveWeather}
      />
      <PanelTabs
        activeTab={activeTab}
        ordersCount={state.orders.length}
        suppliersCount={state.suppliers.length}
        onTabChange={onTabChange}
      />
      <RightPanelBody {...props} />
    </aside>
  );
}
