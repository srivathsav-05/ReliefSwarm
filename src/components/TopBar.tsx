import {
  AlertTriangle,
  BarChart3,
  Pause,
  Play,
  PlayCircle,
  Radio,
  RefreshCw,
  RotateCcw,
  Waves,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { formatSimTime } from '../engine/simulator';
import type { SimRunState } from '../types/domain';

interface TopBarProps {
  runState: SimRunState;
  simTimeSec: number;
  speedMultiplier: number;
  routeCount: number;
  routeProvider: string | null;
  routesStatus: 'loading' | 'ready' | 'error';
  onlineMode: boolean;
  rateLimited: boolean;
  injectFloodOpen: boolean;
  autoPlayActive: boolean;
  benchmarkRunning: boolean;
  benchmarkProgress: { completed: number; total: number } | null;
  scenarioLabel?: string;
  isLiveMode?: boolean;
  liveRefreshing?: boolean;
  onRefreshLive?: () => void;
  onOpenEventPicker?: () => void;
  onStartPause: () => void;
  onReset: () => void;
  onSpeedChange: (speed: number) => void;
  onToggleOnline: () => void;
  onToggleInjectFlood: () => void;
  onGpsDropout: () => void;
  onRunBenchmark: () => void;
  onToggleAutoPlay: () => void;
}

const SPEED_OPTIONS = [1, 2, 5, 10];

function TopBarBrand({
  scenarioLabel,
  onOpenEventPicker,
}: {
  scenarioLabel: string;
  onOpenEventPicker?: () => void;
}) {
  return (
    <div className="flex items-center gap-grid-2 min-w-0">
      <div className="flex items-center gap-grid-1">
        <Waves className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
        <h1 className="font-title text-title-md text-on-surface tracking-tight">ReliefSwarm</h1>
      </div>
      {onOpenEventPicker ? (
        <button
          type="button"
          onClick={onOpenEventPicker}
          aria-label="Choose scenario event"
          title={scenarioLabel}
          className="inline-flex max-w-[165px] shrink-0 items-center gap-1 font-mono text-mono-sm px-grid-1 py-0.5 rounded-sm bg-surface border border-outline hover:border-primary text-on-surface-muted hover:text-on-surface transition-colors"
        >
          <span className="truncate">{scenarioLabel}</span>
        </button>
      ) : (
        <span className="hidden 2xl:inline-flex font-mono text-mono-sm px-grid-1 py-0.5 rounded-sm bg-surface border border-outline text-on-surface-muted">
          {scenarioLabel}
        </span>
      )}
    </div>
  );
}

function TopBarStatusPill({
  simTimeSec,
  statusLabel,
  statusStyles,
  isLiveMode,
  liveRefreshing,
  onRefreshLive,
}: {
  simTimeSec: number;
  statusLabel: string;
  statusStyles: string;
  isLiveMode: boolean;
  liveRefreshing: boolean;
  onRefreshLive?: () => void;
}) {
  return (
    <div className="flex items-center gap-grid-1 px-grid-1 py-1 rounded bg-surface border border-outline">
      <span
        className="font-mono text-mono-md text-on-surface tabular-nums"
        aria-label={`Simulation time ${formatSimTime(simTimeSec)}`}
      >
        {formatSimTime(simTimeSec)}
      </span>
      <span
        role="status"
        className={`font-mono text-mono-sm px-1.5 py-0.5 rounded-sm ${statusStyles}`}
      >
        {statusLabel}
      </span>
      {isLiveMode && onRefreshLive && (
        <button
          type="button"
          disabled={liveRefreshing}
          onClick={onRefreshLive}
          aria-label="Refresh live hazards"
          title="Refresh live hazards"
          className="p-0.5 rounded-sm text-on-surface-muted hover:text-primary disabled:opacity-45"
        >
          <RefreshCw className={`w-3 h-3 ${liveRefreshing ? 'animate-spin' : ''}`} />
        </button>
      )}
    </div>
  );
}

function TopBarSpeedAndOnline({
  speedMultiplier,
  onSpeedChange,
  onlineMode,
  rateLimited,
  routeCount,
  routeProvider,
  onToggleOnline,
}: {
  speedMultiplier: number;
  onSpeedChange: (s: number) => void;
  onlineMode: boolean;
  rateLimited: boolean;
  routeCount: number;
  routeProvider: string | null;
  onToggleOnline: () => void;
}) {
  return (
    <>
      <div
        className="hidden sm:flex items-center rounded bg-surface border border-outline p-0.5"
        role="group"
        aria-label="Simulation speed"
      >
        {SPEED_OPTIONS.map((spd) => (
          <button
            key={spd}
            type="button"
            onClick={() => onSpeedChange(spd)}
            aria-pressed={speedMultiplier === spd}
            aria-label={`Speed ${spd}x`}
            className={`px-2 py-1 rounded-sm font-mono text-mono-sm transition-colors duration-state-change ${
              speedMultiplier === spd
                ? 'bg-primary-container text-on-primary-container'
                : 'text-on-surface-muted hover:text-on-surface'
            }`}
          >
            {spd}x
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onToggleOnline}
        aria-pressed={onlineMode && !rateLimited}
        aria-label={
          rateLimited
            ? 'Offline: online limit reached, using cached data'
            : onlineMode
              ? 'Online mode on. Press to switch to Offline cached mode'
              : 'Offline cached mode. Press to switch to Online mode'
        }
        className={`inline-flex items-center gap-1.5 h-8 px-grid-1 rounded border font-mono text-mono-sm transition-colors duration-state-change ${
          onlineMode && !rateLimited
            ? 'bg-primary-container border-primary text-on-primary-container'
            : 'bg-surface border-outline text-on-surface-muted hover:border-outline-strong'
        }`}
        title="Toggle between Offline/Cached mode (default) and Online /api proxy mode"
      >
        {onlineMode && !rateLimited ? (
          <Wifi className="w-3.5 h-3.5 text-primary" />
        ) : (
          <WifiOff className="w-3.5 h-3.5 text-on-surface-muted" />
        )}
        <span className="hidden xl:inline">
          {rateLimited
            ? 'Offline (Cap hit)'
            : onlineMode
              ? 'Online Mode'
              : routeCount > 0
                ? `Offline (${routeProvider?.toUpperCase()})`
                : 'Offline'}
        </span>
      </button>
    </>
  );
}

function TopBarPlayButtons({
  runState,
  routesStatus,
  autoPlayActive,
  onStartPause,
  onToggleAutoPlay,
}: Pick<
  TopBarProps,
  'runState' | 'routesStatus' | 'autoPlayActive' | 'onStartPause' | 'onToggleAutoPlay'
>) {
  const isRunning = runState === 'running';
  const startDisabled = routesStatus !== 'ready';
  const startLabel = isRunning
    ? 'Pause'
    : runState === 'paused'
      ? 'Resume'
      : routesStatus === 'loading'
        ? 'Loading'
        : 'Start';
  return (
    <>
      <button
        type="button"
        onClick={onStartPause}
        disabled={startDisabled}
        title={
          routesStatus === 'error'
            ? 'Route snapshot failed to load'
            : routesStatus === 'loading'
              ? 'Loading cached routes...'
              : undefined
        }
        className={`inline-flex items-center gap-1.5 h-8 px-grid-2 rounded font-label text-label-md transition-colors duration-state-change disabled:opacity-45 disabled:cursor-not-allowed ${
          isRunning
            ? 'bg-surface-elevated border border-outline-strong text-on-surface hover:border-primary'
            : 'bg-primary text-on-primary hover:opacity-90'
        }`}
      >
        {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        <span>{startLabel}</span>
      </button>
      <button
        type="button"
        onClick={onToggleAutoPlay}
        disabled={startDisabled}
        aria-pressed={autoPlayActive}
        className={`inline-flex items-center gap-1.5 h-8 px-grid-1 rounded border font-label text-label-md transition-colors duration-state-change disabled:opacity-45 ${
          autoPlayActive
            ? 'bg-success-container border-success text-on-success-container'
            : 'bg-surface border-outline text-on-surface hover:border-primary'
        }`}
        title="Run scripted Auto-Play Demo (headline triage -> conditional flood reroute -> benchmark)"
      >
        <PlayCircle className="w-3.5 h-3.5" />
        <span>{autoPlayActive ? 'Stop Demo' : 'Auto-Play Demo'}</span>
      </button>
    </>
  );
}

function TopBarSecondaryButtons({
  routesStatus,
  benchmarkRunning,
  benchmarkProgress,
  onRunBenchmark,
  onReset,
}: Pick<
  TopBarProps,
  'routesStatus' | 'benchmarkRunning' | 'benchmarkProgress' | 'onRunBenchmark' | 'onReset'
>) {
  const startDisabled = routesStatus !== 'ready';
  const benchLabel =
    benchmarkRunning && benchmarkProgress
      ? `Run ${benchmarkProgress.completed}/${benchmarkProgress.total}`
      : benchmarkRunning
        ? 'Running...'
        : 'Run Benchmark';
  return (
    <>
      <button
        type="button"
        onClick={onRunBenchmark}
        disabled={startDisabled || benchmarkRunning}
        aria-busy={benchmarkRunning}
        aria-label={
          benchmarkRunning && benchmarkProgress
            ? `Benchmark running, ${benchmarkProgress.completed} of ${benchmarkProgress.total} runs done`
            : 'Run Benchmark: 30 seeded runs'
        }
        className="inline-flex items-center gap-1.5 h-8 px-grid-1 rounded bg-surface border border-outline text-on-surface hover:border-primary font-label text-label-md transition-colors duration-state-change disabled:opacity-45"
        title="Run 30-variation headless benchmark in a Web Worker"
      >
        <BarChart3 className="w-3.5 h-3.5 text-primary" />
        <span className="hidden md:inline">{benchLabel}</span>
      </button>
      <button
        type="button"
        onClick={onReset}
        aria-label="Reset simulation"
        className="inline-flex items-center gap-1.5 h-8 px-grid-1 rounded bg-surface border border-outline text-on-surface-muted hover:text-on-surface hover:border-outline-strong font-label text-label-md transition-colors duration-state-change"
        title="Reset simulation to 00:00:00"
      >
        <RotateCcw className="w-3.5 h-3.5" />
        <span className="hidden xl:inline">Reset</span>
      </button>
    </>
  );
}

function TopBarActionButtons(props: TopBarProps) {
  const { routesStatus, injectFloodOpen, onToggleInjectFlood, onGpsDropout } = props;
  const startDisabled = routesStatus !== 'ready';
  return (
    <>
      <TopBarPlayButtons {...props} />
      <button
        type="button"
        onClick={onToggleInjectFlood}
        disabled={startDisabled}
        aria-pressed={injectFloodOpen}
        aria-label="Inject Flood"
        title="Open the flood zone picker"
        className={`inline-flex items-center gap-1.5 h-8 px-grid-1 rounded font-label text-label-md border transition-colors duration-state-change disabled:opacity-45 ${
          injectFloodOpen
            ? 'bg-danger-container border-danger text-on-danger-container'
            : 'bg-surface border-outline text-on-surface hover:border-warning'
        }`}
      >
        <AlertTriangle className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Inject Flood</span>
      </button>
      <button
        type="button"
        onClick={onGpsDropout}
        disabled={startDisabled}
        aria-label="GPS Dropout: pause GPS for one truck for 10 simulated minutes"
        className="inline-flex items-center gap-1.5 h-8 px-grid-1 rounded bg-surface border border-outline text-on-surface hover:border-warning font-label text-label-md transition-colors duration-state-change disabled:opacity-45"
        title="Pause GPS telemetry for one truck for 10 sim min (offline-safe chaos test)"
      >
        <Radio className="w-3.5 h-3.5 text-warning" />
        <span className="hidden lg:inline">GPS Dropout</span>
      </button>
      <TopBarSecondaryButtons {...props} />
    </>
  );
}

export function TopBar(props: TopBarProps) {
  const {
    runState,
    simTimeSec,
    scenarioLabel = 'Vijayawada (Simulated)',
    isLiveMode = false,
  } = props;
  const statusLabel =
    runState === 'running'
      ? 'RUNNING'
      : runState === 'paused'
        ? 'PAUSED'
        : isLiveMode
          ? 'LIVE'
          : 'IDLE';
  const statusStyles =
    runState === 'running'
      ? 'bg-success-container text-on-success-container'
      : runState === 'paused' || isLiveMode
        ? 'bg-warning-container text-on-warning-container'
        : 'bg-surface border border-outline text-on-surface-muted';

  return (
    <header
      aria-label="Simulation controls"
      className="min-h-topbar-h py-1 shrink-0 bg-surface-panel border-b border-outline px-grid-2 flex flex-wrap items-center justify-between gap-grid-1"
    >
      <TopBarBrand scenarioLabel={scenarioLabel} onOpenEventPicker={props.onOpenEventPicker} />
      <div className="flex items-center gap-grid-1 flex-wrap justify-end">
        <TopBarStatusPill
          simTimeSec={simTimeSec}
          statusLabel={statusLabel}
          statusStyles={statusStyles}
          isLiveMode={isLiveMode}
          liveRefreshing={props.liveRefreshing ?? false}
          onRefreshLive={props.onRefreshLive}
        />
        <TopBarActionButtons {...props} />
        <TopBarSpeedAndOnline
          speedMultiplier={props.speedMultiplier}
          onSpeedChange={props.onSpeedChange}
          onlineMode={props.onlineMode}
          rateLimited={props.rateLimited}
          routeCount={props.routeCount}
          routeProvider={props.routeProvider}
          onToggleOnline={props.onToggleOnline}
        />
      </div>
    </header>
  );
}
