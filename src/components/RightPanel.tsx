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
  liveRefreshing?: boolean;
  liveNextUpdateSec?: number | null;
  onRefreshLive?: () => void;
  selectedGdacsId?: string | null;
  onSelectGdacsEvent?: (ev: LiveGdacsAlert) => void;
}

function useResetScrollOnTabChange(
  ref: React.RefObject<HTMLDivElement | null>,
  activeTab: PanelTab
) {
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, [ref, activeTab]);
}

function RightPanelBody(props: RightPanelProps) {
  const {
    state,
    onlineMode,
    onSubmitNeed,
    lastIntakeNotice,
    benchmarkReport,
    benchmarkRunning,
    benchmarkProgress,
    onRunBenchmark,
    activeTab,
    onTabChange,
    dataSources,
    dischargeTimeline,
    onSubmitVoiceAudio,
    onSubmitFloodPhoto,
    liveStatusText,
    liveFeed,
    liveRefreshing = false,
    onRefreshLive,
    selectedGdacsId = null,
    onSelectGdacsEvent,
  } = props;
  const tabPanelRef = useRef<HTMLDivElement | null>(null);
  useResetScrollOnTabChange(tabPanelRef, activeTab);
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
        <>
          {liveFeed && onRefreshLive && (
            <LiveHazardsCard
              feed={liveFeed}
              refreshing={liveRefreshing}
              onRefresh={onRefreshLive}
              nextUpdateSec={props.liveNextUpdateSec}
              selectedEventId={selectedGdacsId}
              onSelectEvent={onSelectGdacsEvent}
            />
          )}
          <ReportNeedForm
            onlineMode={onlineMode}
            lastIntakeNotice={lastIntakeNotice}
            liveStatusText={liveStatusText}
            onSubmitNeed={onSubmitNeed}
            onSubmitVoiceAudio={onSubmitVoiceAudio}
            onSubmitFloodPhoto={onSubmitFloodPhoto}
          />
          <DecisionCard decisions={state.decisions} />
          <AgentFeed feed={state.feed} />
          <BenchmarkPreview benchmarkReport={benchmarkReport} onTabChange={onTabChange} />
        </>
      )}
      {activeTab === 'orders' && <OrdersTab orders={state.orders} />}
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
