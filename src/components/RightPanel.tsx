import {
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Package,
  Send,
  ShieldCheck,
  Truck as TruckIcon,
} from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { UNIT_DEFINITIONS } from '../config/demand';
import type { BenchmarkReport, MetricStats } from '../engine/benchmark';
import { formatSimTime } from '../engine/simulator';
import type {
  AgentRole,
  OrderStatus,
  RegionalSupplier,
  ReliefOrder,
  SimulationState,
} from '../types/domain';
import { SUPPLY_ITEMS } from '../types/domain';

interface RightPanelProps {
  state: SimulationState;
  onlineMode: boolean;
  liveWeatherEnabled: boolean;
  onToggleLiveWeather: () => void;
  onSubmitNeed: (text: string) => Promise<void>;
  lastIntakeNotice: string | null;
  benchmarkReport: BenchmarkReport | null;
  benchmarkRunning: boolean;
  benchmarkProgress: { completed: number; total: number } | null;
  onRunBenchmark: () => void;
  activeTab: PanelTab;
  onTabChange: (tab: PanelTab) => void;
  autoPlayStage: string | null;
}

export type PanelTab = 'overview' | 'orders' | 'suppliers' | 'benchmark';

const TAB_ORDER: PanelTab[] = ['overview', 'orders', 'suppliers', 'benchmark'];

// WAI-ARIA tabs pattern: Left/Right/Home/End move between tabs.
export function nextTabForKey(current: PanelTab, key: string): PanelTab | null {
  const idx = TAB_ORDER.indexOf(current);
  if (key === 'ArrowRight') return TAB_ORDER[(idx + 1) % TAB_ORDER.length];
  if (key === 'ArrowLeft') return TAB_ORDER[(idx - 1 + TAB_ORDER.length) % TAB_ORDER.length];
  if (key === 'Home') return TAB_ORDER[0];
  if (key === 'End') return TAB_ORDER[TAB_ORDER.length - 1];
  return null;
}

const AGENT_STYLES: Record<AgentRole, { badge: string; border: string }> = {
  weather: {
    badge: 'bg-agent-weather/15 text-agent-weather border-agent-weather/40',
    border: 'border-l-agent-weather',
  },
  triage: {
    badge: 'bg-agent-triage/15 text-agent-triage border-agent-triage/40',
    border: 'border-l-agent-triage',
  },
  route: {
    badge: 'bg-agent-route/15 text-agent-route border-agent-route/40',
    border: 'border-l-agent-route',
  },
  dispatcher: {
    badge: 'bg-agent-dispatcher/15 text-agent-dispatcher border-agent-dispatcher/40',
    border: 'border-l-agent-dispatcher',
  },
};

const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  created: 'bg-warning-container text-on-warning-container',
  reserved: 'bg-primary-container text-on-primary-container',
  picked_up: 'bg-surface-elevated text-primary border border-primary/40',
  partially_delivered: 'bg-warning-container text-on-warning-container border border-warning/40',
  blocked: 'bg-danger-container text-on-danger-container border border-danger/50',
  delivered: 'bg-success-container text-on-success-container',
};

function formatStat(stat: MetricStats | null, unit = ''): string {
  if (!stat) return '--';
  return `${stat.mean}${unit} (${stat.min}-${stat.max})`;
}

function SupplierCard({ sup }: { sup: RegionalSupplier }) {
  return (
    <div className="rounded bg-surface border border-outline p-grid-1 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-title text-title-sm text-on-surface truncate">{sup.name}</span>
        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-sm bg-surface-elevated border border-outline text-on-surface-muted">
          Simulated
        </span>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {SUPPLY_ITEMS.map((item) => {
          const avail = sup.stock[item];
          const init = sup.initialStock[item];
          const pct = init > 0 ? Math.round((avail / init) * 100) : 0;
          return (
            <div
              key={item}
              className="rounded-sm bg-surface-panel border border-outline px-2 py-1"
            >
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-on-surface-muted">{item}</span>
                <span className="font-mono text-on-surface">
                  {avail}/{init}
                </span>
              </div>
              <div className="mt-1 h-1 rounded-full bg-surface overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-state-change"
                  style={{ width: `${pct}%` }}
                />
              </div>
              {sup.reserved[item] > 0 && (
                <div className="mt-0.5 font-mono text-[10px] text-primary">
                  Reserved: {sup.reserved[item]}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function OrderRow({ order }: { order: ReliefOrder }) {
  return (
    <div className="rounded bg-surface border border-outline px-2.5 py-2 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono text-mono-sm text-on-surface-muted">{order.id}</span>
          <span className="font-title text-title-sm text-on-surface truncate">
            {order.siteName}
          </span>
        </div>
        <span
          className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm uppercase shrink-0 ${ORDER_STATUS_STYLES[order.status]}`}
        >
          {order.status.replace('_', ' ')}
        </span>
      </div>
      <div className="flex items-center justify-between text-body-sm text-on-surface-muted">
        <span>
          {order.siteTier} | {order.item}: {order.fulfilledQuantity}/{order.quantity}
          {order.reservedQuantity > 0 ? ` (${order.reservedQuantity} in flight)` : ''}
        </span>
        <span className="font-mono text-mono-sm text-on-surface">
          {order.assignedTruckId ? order.assignedTruckId.replace('trk_', 'Truck ') : 'Unassigned'}
        </span>
      </div>
      {order.status === 'blocked' && order.blockedReason && (
        <div className="font-mono text-[11px] text-danger">
          Blocked: {order.blockedReason}
        </div>
      )}
    </div>
  );
}

export function RightPanel({
  state,
  onlineMode,
  liveWeatherEnabled,
  onToggleLiveWeather,
  onSubmitNeed,
  lastIntakeNotice,
  benchmarkReport,
  benchmarkRunning,
  benchmarkProgress,
  onRunBenchmark,
  activeTab,
  onTabChange,
  autoPlayStage,
}: RightPanelProps) {
  const [decisionIdx, setDecisionIdx] = useState(0);
  const [needText, setNeedText] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const activeTrucks = state.trucks.filter((t) => t.status !== 'idle').length;
  const deliveredOrders = state.orders.filter((o) => o.status === 'delivered').length;
  const autonomyText =
    state.totalDispatches > 0
      ? `${Math.round((state.autonomousDispatches / state.totalDispatches) * 100)}%`
      : '--';

  const safeDecisionIdx = Math.min(decisionIdx, Math.max(0, state.decisions.length - 1));
  const currentDecision = state.decisions[safeDecisionIdx] ?? null;

  const peakRain = state.weatherReadings.reduce(
    (max, r) => (r.precipitationMm > max ? r.precipitationMm : max),
    0
  );

  const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const next = nextTabForKey(activeTab, e.key);
    if (!next) return;
    e.preventDefault();
    onTabChange(next);
    document.getElementById(`panel-tab-${next}`)?.focus();
  };

  const handleNeedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = needText.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    try {
      await onSubmitNeed(trimmed);
      setNeedText('');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <aside
      id="operations-panel"
      aria-label="Operations panel"
      className="h-full bg-surface-panel border-l border-outline flex flex-col overflow-hidden"
    >
      {/* Live KPI strip */}
      <div
        className="grid grid-cols-3 gap-px bg-outline border-b border-outline shrink-0"
        role="group"
        aria-label="Live totals"
      >
        <div className="bg-surface-panel px-grid-2 py-grid-1">
          <div className="font-label text-section-label uppercase text-on-surface-muted flex items-center gap-1">
            <TruckIcon className="w-3 h-3 text-primary" />
            <span>Fleet</span>
          </div>
          <div className="font-mono text-mono-md text-on-surface mt-0.5">
            {activeTrucks}/{state.trucks.length} active
          </div>
        </div>
        <div className="bg-surface-panel px-grid-2 py-grid-1">
          <div className="font-label text-section-label uppercase text-on-surface-muted flex items-center gap-1">
            <Package className="w-3 h-3 text-success" />
            <span>Orders</span>
          </div>
          <div className="font-mono text-mono-md text-on-surface mt-0.5">
            {deliveredOrders}/{state.orders.length} done
          </div>
        </div>
        <div className="bg-surface-panel px-grid-2 py-grid-1">
          <div className="font-label text-section-label uppercase text-on-surface-muted flex items-center gap-1">
            <ShieldCheck className="w-3 h-3 text-agent-dispatcher" />
            <span>Autonomy</span>
          </div>
          <div className="font-mono text-mono-md text-on-surface mt-0.5">{autonomyText}</div>
        </div>
      </div>

      {/* Auto-Play status banner */}
      {autoPlayStage && (
        <div
          role="status"
          className="px-grid-2 py-1.5 bg-primary-container border-b border-primary/40 text-[11px] font-mono text-on-primary-container shrink-0"
        >
          {autoPlayStage}
        </div>
      )}

      {/* Weather source bar */}
      <div className="px-grid-2 py-1.5 bg-surface border-b border-outline flex items-center justify-between gap-2 text-[11px] shrink-0">
        <div className="flex items-center gap-1.5 text-on-surface-muted min-w-0">
          <CloudRain className="w-3.5 h-3.5 text-agent-weather shrink-0" />
          <span className="truncate">
            {liveWeatherEnabled && onlineMode
              ? 'Rainfall: Live (Open-Meteo current)'
              : state.weatherSourceLabel}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="font-mono text-on-surface">
            Peak {peakRain.toFixed(1)} mm/h
          </span>
          {onlineMode && (
            <button
              type="button"
              onClick={onToggleLiveWeather}
              aria-pressed={liveWeatherEnabled}
              aria-label="Use live Open-Meteo rainfall"
              className={`px-1.5 py-0.5 rounded-sm font-mono text-[10px] border ${
                liveWeatherEnabled
                  ? 'bg-primary-container border-primary text-on-primary-container'
                  : 'bg-surface-panel border-outline text-on-surface-muted'
              }`}
            >
              {liveWeatherEnabled ? 'Live ON' : 'Use Live'}
            </button>
          )}
        </div>
      </div>

      {/* Tab Navigation */}
      <div
        role="tablist"
        aria-label="Operations views"
        className="flex border-b border-outline bg-surface shrink-0 px-grid-1 gap-grid-1"
      >
        {(
          [
            { id: 'overview', label: 'Operations' },
            { id: 'orders', label: `Orders (${state.orders.length})` },
            { id: 'suppliers', label: `Regional Suppliers (${state.suppliers.length})` },
            { id: 'benchmark', label: 'Benchmark' },
          ] as Array<{ id: PanelTab; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            id={`panel-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === item.id}
            aria-controls="panel-tabpanel"
            tabIndex={activeTab === item.id ? 0 : -1}
            onKeyDown={handleTabKeyDown}
            onClick={() => onTabChange(item.id)}
            className={`px-2 py-2 font-label text-label-md border-b-2 transition-colors duration-state-change ${
              activeTab === item.id
                ? 'border-primary text-primary'
                : 'border-transparent text-on-surface-muted hover:text-on-surface'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Panel Body */}
      <div
        id="panel-tabpanel"
        role="tabpanel"
        aria-labelledby={`panel-tab-${activeTab}`}
        tabIndex={0}
        className="flex-1 overflow-y-auto p-grid-2 space-y-grid-2"
      >
        {activeTab === 'overview' && (
          <>
            {/* Report a need */}
            <section className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="report-need-input"
                  className="font-label text-section-label uppercase text-on-surface-muted"
                >
                  Report a need
                </label>
                <span className="font-mono text-[10px] text-on-surface-muted">
                  {onlineMode ? 'Gemini Flash' : 'Cached / Parser'}
                </span>
              </div>
              <form onSubmit={handleNeedSubmit} className="flex gap-1.5">
                <input
                  id="report-need-input"
                  type="text"
                  value={needText}
                  onChange={(e) => setNeedText(e.target.value)}
                  maxLength={500}
                  autoComplete="off"
                  aria-describedby="report-need-help"
                  placeholder="Singh Nagar shelter, 300 people, urgent water"
                  className="flex-1 min-w-0 h-8 px-2 rounded-sm bg-surface-panel border border-outline-strong text-body-sm text-on-surface placeholder:text-on-surface-muted focus:border-primary"
                />
                <button
                  type="submit"
                  disabled={!needText.trim() || submitting}
                  aria-label={submitting ? 'Adding need' : 'Add need as a relief order'}
                  className="h-8 px-2.5 rounded-sm bg-primary text-on-primary font-label text-label-sm inline-flex items-center gap-1 disabled:opacity-45"
                >
                  <Send className="w-3 h-3" />
                  <span>{submitting ? '...' : 'Add'}</span>
                </button>
              </form>
              <p id="report-need-help" className="sr-only">
                Describe the site, number of people, item and urgency. The engine computes the quantity.
              </p>
              <div role="status" className="font-mono text-[11px] text-primary">
                {lastIntakeNotice ?? ''}
              </div>
            </section>

            {/* Decision Card */}
            <section className="rounded bg-surface border border-outline p-grid-2 space-y-grid-1">
              <div className="flex items-center justify-between">
                <span className="font-label text-section-label uppercase text-on-surface-muted">
                  Decision Card
                </span>
                {state.decisions.length > 0 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safeDecisionIdx >= state.decisions.length - 1}
                      onClick={() => setDecisionIdx((v) => v + 1)}
                      className="p-0.5 rounded bg-surface-panel border border-outline text-on-surface-muted hover:text-on-surface disabled:opacity-40"
                      aria-label="Older decision"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono text-mono-sm text-on-surface-muted">
                      {safeDecisionIdx + 1}/{state.decisions.length}
                    </span>
                    <button
                      type="button"
                      disabled={safeDecisionIdx <= 0}
                      onClick={() => setDecisionIdx((v) => Math.max(0, v - 1))}
                      className="p-0.5 rounded bg-surface-panel border border-outline text-on-surface-muted hover:text-on-surface disabled:opacity-40"
                      aria-label="Newer decision"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {!currentDecision ? (
                <p className="text-body-sm text-on-surface-muted">
                  No dispatches yet. Press Start to stream relief requests and compute assignments.
                </p>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-title text-title-sm text-on-surface">
                        {currentDecision.truckName} to {currentDecision.chosen.siteName}
                      </div>
                      <div className="text-body-sm text-primary">
                        {currentDecision.chosen.quantity} {currentDecision.chosen.item} from{' '}
                        {currentDecision.chosen.supplierName}
                      </div>
                    </div>
                    <span
                      className={`font-mono text-mono-sm px-1.5 py-0.5 rounded-sm shrink-0 ${
                        currentDecision.autonomous
                          ? 'bg-success-container text-on-success-container'
                          : 'bg-warning-container text-on-warning-container'
                      }`}
                    >
                      Conf {currentDecision.confidence.total.toFixed(2)}
                    </span>
                  </div>

                  <p className="text-body-sm text-on-surface bg-surface-elevated border border-outline rounded-sm p-2">
                    {currentDecision.whyText}
                  </p>

                  {currentDecision.additionalStops.length > 0 && (
                    <div className="text-[11px] font-mono text-primary">
                      Multi-stop additions:{' '}
                      {currentDecision.additionalStops
                        .map((s) => `${s.siteName} (${s.quantity} ${s.item}, +${s.etaMinutes}m)`)
                        .join('; ')}
                    </div>
                  )}

                  <div className="grid grid-cols-4 gap-1 text-[10px] font-mono">
                    <div className="bg-surface-panel rounded-sm p-1 border border-outline">
                      <div className="text-on-surface-muted">Margin</div>
                      <div className="text-on-surface">
                        {currentDecision.confidence.margin.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-surface-panel rounded-sm p-1 border border-outline">
                      <div className="text-on-surface-muted">Hazard</div>
                      <div className="text-on-surface">
                        {currentDecision.confidence.hazardClearance.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-surface-panel rounded-sm p-1 border border-outline">
                      <div className="text-on-surface-muted">Fresh</div>
                      <div className="text-on-surface">
                        {currentDecision.confidence.dataFreshness.toFixed(2)}
                      </div>
                    </div>
                    <div className="bg-surface-panel rounded-sm p-1 border border-outline">
                      <div className="text-on-surface-muted">Stock</div>
                      <div className="text-on-surface">
                        {currentDecision.confidence.stockCertainty.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  {currentDecision.alternatives.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-outline">
                      <div className="font-label text-[10px] uppercase text-on-surface-muted">
                        Rejected Alternatives
                      </div>
                      {currentDecision.alternatives.map((alt) => (
                        <div
                          key={`${alt.orderId}_${alt.supplierId}`}
                          className="flex items-center justify-between text-[11px] font-mono text-on-surface-muted bg-surface-panel px-2 py-1 rounded-sm border border-outline"
                        >
                          <span className="truncate pr-2">
                            {alt.siteName} ({alt.siteTier})
                          </span>
                          <span className="shrink-0">
                            ETA {alt.etaMinutes}m | val {alt.siteValue.toFixed(2)} | cost{' '}
                            {alt.cost.toFixed(1)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Agent Negotiation Feed */}
            <section className="rounded bg-surface border border-outline p-grid-2 space-y-grid-1">
              <div className="flex items-center justify-between">
                <span className="font-label text-section-label uppercase text-on-surface-muted">
                  Agent Negotiation Feed
                </span>
                <span className="font-mono text-mono-sm text-on-surface-muted">
                  {state.feed.length} events
                </span>
              </div>

              {state.feed.length === 0 ? (
                <p className="text-body-sm text-on-surface-muted">
                  Agent feed is empty while IDLE.
                </p>
              ) : (
                <div
                  role="log"
                  aria-label="Agent Negotiation Feed"
                  aria-live="off"
                  tabIndex={0}
                  className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1"
                >
                  {state.feed.map((entry) => {
                    const style = AGENT_STYLES[entry.agent];
                    return (
                      <div
                        key={entry.id}
                        className={`rounded-sm bg-surface-panel border border-outline border-l-2 ${style.border} p-2 space-y-1`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.5 rounded-sm border ${style.badge}`}
                          >
                            {entry.agentLabel}
                          </span>
                          <span className="font-mono text-[10px] text-on-surface-muted">
                            {formatSimTime(entry.simTimeSec)}
                          </span>
                        </div>
                        <p className="text-body-sm text-on-surface">{entry.message}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Benchmark Preview Card */}
            <section className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-label text-section-label uppercase text-on-surface-muted">
                  Benchmark Scoreboard
                </span>
                {benchmarkReport && (
                  <button
                    type="button"
                    onClick={() => onTabChange('benchmark')}
                    className="font-mono text-[11px] text-primary hover:underline"
                  >
                    View full table
                  </button>
                )}
              </div>
              {!benchmarkReport ? (
                <p className="text-body-sm text-on-surface-muted">
                  Run the benchmark to see results
                </p>
              ) : (
                <div className="grid grid-cols-3 gap-1.5 text-[11px] font-mono">
                  {benchmarkReport.summaries.map((s) => (
                    <div
                      key={s.policy}
                      className="rounded-sm bg-surface-panel border border-outline p-1.5"
                    >
                      <div className="text-on-surface-muted truncate">{s.label}</div>
                      <div className="text-on-surface font-semibold">
                        {s.priorityWeightedDeliveredPct.mean}% need
                      </div>
                      <div className="text-[10px] text-primary">
                        {s.autonomyPct ? `${s.autonomyPct.mean}% auto` : `${s.wastedTrips.mean} wasted`}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}

        {activeTab === 'orders' && (
          <section className="space-y-1.5">
            {state.orders.length === 0 ? (
              <div className="rounded bg-surface border border-outline p-grid-2 text-body-sm text-on-surface-muted">
                No relief orders yet. Press Start or report a need above.
              </div>
            ) : (
              state.orders.map((ord) => <OrderRow key={ord.id} order={ord} />)
            )}
          </section>
        )}

        {activeTab === 'suppliers' && (
          <section className="space-y-2">
            {state.suppliers.map((sup) => (
              <SupplierCard key={sup.id} sup={sup} />
            ))}
            <div className="rounded bg-surface border border-outline p-grid-2 space-y-1">
              <div className="font-label text-section-label uppercase text-on-surface-muted">
                Unit Definitions & Assumptions
              </div>
              {SUPPLY_ITEMS.map((item) => (
                <div key={item} className="text-[11px] text-on-surface-muted">
                  <span className="text-on-surface font-medium">{item}:</span>{' '}
                  {UNIT_DEFINITIONS[item].label} ({UNIT_DEFINITIONS[item].detail})
                </div>
              ))}
              <div className="text-[10px] font-mono text-on-surface-muted pt-1 border-t border-outline">
                Trucks, stock, and per-person unit rates are simulated planning assumptions.
              </div>
            </div>
          </section>
        )}

        {activeTab === 'benchmark' && (
          <section className="space-y-grid-2">
            <div className="rounded bg-surface border border-outline p-grid-2 flex items-center justify-between gap-2">
              <div>
                <div className="font-title text-title-sm text-on-surface">
                  Benchmark Scoreboard (30 Seeded Runs)
                </div>
                <div className="text-[11px] text-on-surface-muted">
                  Same scenarios, same cached ORS routes. Mean and min-max range shown.
                </div>
              </div>
              <button
                type="button"
                disabled={benchmarkRunning}
                onClick={onRunBenchmark}
                className="h-8 px-2.5 rounded bg-primary text-on-primary font-label text-label-sm disabled:opacity-45 shrink-0"
              >
                {benchmarkRunning && benchmarkProgress
                  ? `Run ${benchmarkProgress.completed}/${benchmarkProgress.total}`
                  : benchmarkRunning
                    ? 'Running...'
                    : benchmarkReport
                      ? 'Re-run'
                      : 'Run Benchmark'}
              </button>
            </div>

            {benchmarkRunning && benchmarkProgress && (
              <div className="rounded bg-surface border border-outline p-grid-2 space-y-1.5">
                <div className="flex items-center justify-between font-mono text-mono-sm">
                  <span className="text-primary">
                    Running benchmark in Web Worker: Run {benchmarkProgress.completed}/
                    {benchmarkProgress.total}
                  </span>
                  <span className="text-on-surface-muted">
                    {Math.round(
                      (benchmarkProgress.completed / Math.max(1, benchmarkProgress.total)) * 100
                    )}
                    %
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-surface-panel overflow-hidden">
                  <div
                    className="h-full bg-primary transition-all duration-150"
                    style={{
                      width: `${Math.round(
                        (benchmarkProgress.completed / Math.max(1, benchmarkProgress.total)) * 100
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {!benchmarkReport ? (
              <div className="rounded bg-surface border border-outline p-grid-2 text-body-sm text-on-surface-muted">
                Run the benchmark to see results
              </div>
            ) : (
              <>
                {/* 30-Run Mean & Min-Max Table */}
                <div className="rounded bg-surface border border-outline p-grid-1 overflow-x-auto">
                  <div className="font-label text-section-label uppercase text-on-surface-muted px-1 py-1">
                    30 Seeded Variations: Mean (Min-Max)
                  </div>
                  <table className="w-full text-[11px] font-mono border-collapse">
                    <caption className="sr-only">
                      Benchmark over 30 seeded runs: mean and range per metric for each policy
                    </caption>
                    <thead>
                      <tr className="border-b border-outline text-on-surface-muted text-left">
                        <th scope="col" className="py-1.5 px-1">Metric</th>
                        {benchmarkReport.summaries.map((s) => (
                          <th scope="col" key={s.policy} className="py-1.5 px-1">
                            {s.policy === 'relief_swarm'
                              ? 'ReliefSwarm'
                              : s.policy === 'greedy_priority'
                                ? 'Greedy Priority'
                                : 'Normal Dispatch'}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline">
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Priority need %</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.priorityWeightedDeliveredPct, '%')}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Requests done %</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.requestsFulfilledPct, '%')}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Hospital 1st aid</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.hospitalTimeToFirstAidMin, 'm')}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Avg delivery</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.avgDeliveryTimeMin, 'm')}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Total replans</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.totalReplans)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Wasted trips</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.wastedTrips)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Flood delay min</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.floodDelayMinutes, 'm')}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Caught in flood</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td key={s.policy} className="py-1.5 px-1 text-on-surface">
                            {formatStat(s.trucksCaughtInFlood)}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td className="py-1.5 px-1 text-on-surface-muted">Autonomy %</td>
                        {benchmarkReport.summaries.map((s) => (
                          <td
                            key={s.policy}
                            className={`py-1.5 px-1 ${
                              s.autonomyPct && s.autonomyPct.mean >= 80
                                ? 'text-success font-semibold'
                                : 'text-on-surface'
                            }`}
                          >
                            {s.autonomyPct ? formatStat(s.autonomyPct, '%') : 'N/A (rule)'}
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>

                {/* Scripted Headline Scenario */}
                <div className="rounded bg-surface border border-outline p-grid-1 overflow-x-auto">
                  <div className="font-label text-section-label uppercase text-on-surface-muted px-1 py-1">
                    Scripted Demo Scenario (Headline + Demo Flood)
                  </div>
                  <table className="w-full text-[11px] font-mono border-collapse">
                    <caption className="sr-only">Results for the scripted demo scenario</caption>
                    <thead>
                      <tr className="border-b border-outline text-on-surface-muted text-left">
                        <th scope="col" className="py-1 px-1">Policy</th>
                        <th scope="col" className="py-1 px-1">Priority %</th>
                        <th scope="col" className="py-1 px-1">Replans</th>
                        <th scope="col" className="py-1 px-1">Delay</th>
                        <th scope="col" className="py-1 px-1">Caught</th>
                        <th scope="col" className="py-1 px-1">Auto %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-outline">
                      <tr>
                        <td className="py-1 px-1 text-on-surface-muted">Normal Dispatch</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.normal.priorityWeightedDeliveredPct}%</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.normal.totalReplans}</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.normal.floodDelayMinutes}m</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.normal.trucksCaughtInFlood}</td>
                        <td className="py-1 px-1">N/A</td>
                      </tr>
                      <tr>
                        <td className="py-1 px-1 text-on-surface-muted">Greedy Priority</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.greedy.priorityWeightedDeliveredPct}%</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.greedy.totalReplans}</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.greedy.floodDelayMinutes}m</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.greedy.trucksCaughtInFlood}</td>
                        <td className="py-1 px-1">N/A</td>
                      </tr>
                      <tr className="text-primary">
                        <td className="py-1 px-1 font-semibold">ReliefSwarm</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.reliefSwarm.priorityWeightedDeliveredPct}%</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.reliefSwarm.totalReplans}</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.reliefSwarm.floodDelayMinutes}m</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.reliefSwarm.trucksCaughtInFlood}</td>
                        <td className="py-1 px-1">{benchmarkReport.headline.reliefSwarm.autonomyPct}%</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>
        )}
      </div>
    </aside>
  );
}
