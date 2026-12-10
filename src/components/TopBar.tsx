import { Pause, Play, RotateCcw, Waves, WifiOff } from 'lucide-react';
import { formatSimTime } from '../engine/simulator';
import type { SimRunState } from '../types/domain';

interface TopBarProps {
  runState: SimRunState;
  simTimeSec: number;
  speedMultiplier: number;
  routeCount: number;
  routeProvider: string | null;
  routesStatus: 'loading' | 'ready' | 'error';
  onStartPause: () => void;
  onReset: () => void;
  onSpeedChange: (speed: number) => void;
}

const SPEED_OPTIONS = [1, 2, 5, 10];

export function TopBar({
  runState,
  simTimeSec,
  speedMultiplier,
  routeCount,
  routeProvider,
  routesStatus,
  onStartPause,
  onReset,
  onSpeedChange,
}: TopBarProps) {
  const isRunning = runState === 'running';
  const startDisabled = routesStatus !== 'ready';
  const statusLabel =
    runState === 'idle' ? 'IDLE' : runState === 'running' ? 'RUNNING' : 'PAUSED';
  const statusStyles =
    runState === 'running'
      ? 'bg-success-container text-on-success-container'
      : runState === 'paused'
        ? 'bg-warning-container text-on-warning-container'
        : 'bg-surface border border-outline text-on-surface-muted';

  return (
    <header className="h-topbar-h shrink-0 bg-surface-panel border-b border-outline px-grid-2 flex items-center justify-between gap-grid-2">
      <div className="flex items-center gap-grid-2 min-w-0">
        <div className="flex items-center gap-grid-1">
          <Waves className="w-4 h-4 text-primary shrink-0" />
          <span className="font-title text-title-md text-on-surface tracking-tight">
            ReliefSwarm
          </span>
        </div>
        <span className="hidden sm:inline-flex font-mono text-mono-sm px-grid-1 py-0.5 rounded-sm bg-surface border border-outline text-on-surface-muted">
          Vijayawada (Simulated)
        </span>
      </div>

      <div className="flex items-center gap-grid-1 sm:gap-grid-2">
        <div className="flex items-center gap-grid-1 px-grid-1 py-1 rounded bg-surface border border-outline">
          <span className="font-mono text-mono-md text-on-surface tabular-nums">
            {formatSimTime(simTimeSec)}
          </span>
          <span className={`font-mono text-mono-sm px-1.5 py-0.5 rounded-sm ${statusStyles}`}>
            {statusLabel}
          </span>
        </div>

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
          <span>
            {isRunning
              ? 'Pause'
              : runState === 'paused'
                ? 'Resume'
                : routesStatus === 'loading'
                  ? 'Loading'
                  : 'Start'}
          </span>
        </button>

        <button
          type="button"
          onClick={onReset}
          className="inline-flex items-center gap-1.5 h-8 px-grid-1 rounded bg-surface border border-outline text-on-surface-muted hover:text-on-surface hover:border-outline-strong font-label text-label-md transition-colors duration-state-change"
          title="Reset simulation to 00:00:00"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden md:inline">Reset</span>
        </button>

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

        <div
          className="hidden lg:inline-flex items-center gap-1.5 h-8 px-grid-1 rounded bg-surface border border-outline text-on-surface-muted font-mono text-mono-sm"
          title="Phase 1 uses precomputed cached routes only"
        >
          <WifiOff className="w-3.5 h-3.5 text-primary" />
          <span>
            Offline:{' '}
            {routesStatus === 'error'
              ? 'Snapshot error'
              : routeCount > 0
                ? `${routeCount} routes (${routeProvider?.toUpperCase()})`
                : 'Loading cache'}
          </span>
        </div>
      </div>
    </header>
  );
}
