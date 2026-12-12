import { Check, Clock, GitBranch, ShieldAlert, XCircle } from 'lucide-react';
import { explainSafestAction } from '../engine/sim/commanderExplain';
import type { CommanderRequest, CommanderResolution } from '../types/domain';

interface CommanderDockProps {
  queue: CommanderRequest[];
  onResolve: (requestId: string, action: CommanderResolution) => void;
}

function CommanderActions({
  active,
  onResolve,
}: {
  active: CommanderRequest;
  onResolve: (requestId: string, action: CommanderResolution) => void;
}) {
  return (
    <div className="flex items-center gap-1.5 pt-0.5">
      <button
        type="button"
        onClick={() => onResolve(active.id, 'approve')}
        aria-label={`Approve dispatch of ${active.truckName} to ${active.primaryOption.siteName}`}
        className="flex-1 h-8 rounded bg-primary text-on-primary font-label text-label-sm inline-flex items-center justify-center gap-1 hover:opacity-90"
      >
        <Check className="w-3.5 h-3.5" />
        <span>Approve</span>
      </button>

      {active.rerouteOption && (
        <button
          type="button"
          onClick={() => onResolve(active.id, 'reroute')}
          aria-label={`Use detour route for ${active.truckName}`}
          className="flex-1 h-8 rounded bg-success text-on-success font-label text-label-sm inline-flex items-center justify-center gap-1 hover:opacity-90"
        >
          <GitBranch className="w-3.5 h-3.5" />
          <span>Reroute</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => onResolve(active.id, 'reject')}
        aria-label={`Reject dispatch of ${active.truckName}`}
        className="h-8 px-2.5 rounded bg-surface border border-outline-strong text-danger hover:bg-danger-container font-label text-label-sm inline-flex items-center justify-center gap-1"
      >
        <XCircle className="w-3.5 h-3.5" />
        <span>Reject</span>
      </button>
    </div>
  );
}

function CommanderDockHeader({
  truckName,
  remainingQueued,
  secondsLeft,
}: {
  truckName: string;
  remainingQueued: number;
  secondsLeft: number;
}) {
  const isSimulated = /\(Simulated\)\s*$/i.test(truckName);
  const shortTruckName = truckName.replace(/\s*\(Simulated\)\s*$/i, '');
  return (
    <div className="space-y-0.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <ShieldAlert className="w-4 h-4 text-warning shrink-0" />
          <h2
            id="commander-dock-title"
            title={`Human Commander: ${truckName}`}
            className="font-title text-title-sm text-on-surface flex min-w-0 gap-1"
          >
            <span className="truncate">Human Commander:</span>
            <span className="shrink-0 whitespace-nowrap">{shortTruckName}</span>
          </h2>
          {isSimulated && (
            <span
              title="Simulated fleet vehicle"
              className="font-mono text-[10px] px-1 py-0.5 rounded-sm bg-surface-elevated border border-outline text-on-surface-muted shrink-0"
            >
              Sim
            </span>
          )}
        </div>
        <span
          aria-hidden="true"
          className="inline-flex items-center gap-1 font-mono text-mono-sm px-1.5 py-0.5 rounded-sm bg-warning-container text-on-warning-container shrink-0"
        >
          <Clock className="w-3 h-3" />
          <span>{secondsLeft}s</span>
        </span>
      </div>
      {remainingQueued > 0 && (
        <div className="pl-5 font-mono text-[10px] text-on-surface-muted">
          +{remainingQueued} more {remainingQueued === 1 ? 'request' : 'requests'} queued
        </div>
      )}
    </div>
  );
}

// Non-blocking queued Commander dock:
// Shows ONE popup at a time (head of queue), lists remaining count, never blocks the map,
// and counts down 20 s real time for the visible request.
export function CommanderDock({ queue, onResolve }: CommanderDockProps) {
  if (queue.length === 0) return null;

  const active = queue[0];
  const remainingQueued = queue.length - 1;
  const secondsLeft = Math.ceil(active.remainingWallSec);
  const progressPct = Math.min(100, Math.max(0, (active.remainingWallSec / 20) * 100));

  return (
    <div
      className="fixed bottom-10 left-4 sm:left-auto sm:right-[36%] z-[500] w-[350px] max-w-[calc(100vw-2rem)] bg-surface-panel border border-warning rounded shadow-2xl p-grid-2 space-y-2"
      role="region"
      aria-labelledby="commander-dock-title"
    >
      <CommanderDockHeader
        truckName={active.truckName}
        remainingQueued={remainingQueued}
        secondsLeft={secondsLeft}
      />

      <div
        className="h-1 w-full rounded-full bg-surface overflow-hidden"
        role="progressbar"
        aria-label="Time left before the safest option is applied"
        aria-valuemin={0}
        aria-valuemax={20}
        aria-valuenow={secondsLeft}
        aria-valuetext={`${secondsLeft} seconds left`}
      >
        <div
          className="h-full bg-warning transition-all duration-150"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      <div className="text-body-sm text-warning font-medium">{active.reason}</div>
      <div className="rounded-sm bg-surface border border-outline p-2 space-y-1 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-medium text-on-surface">
            {active.primaryOption.siteName} ({active.primaryOption.siteTier})
          </span>
          <span className="font-mono text-on-surface-muted">
            Conf {active.confidence.total.toFixed(2)}
          </span>
        </div>
        <div className="font-mono text-[11px] text-primary">
          {active.primaryOption.quantity} {active.primaryOption.item} | ETA{' '}
          {active.primaryOption.etaMinutes}m | risk +{active.primaryOption.riskPenaltyMinutes}m
        </div>
        {active.rerouteOption && (
          <div className="font-mono text-[11px] text-success">
            Detour option: ETA {active.rerouteOption.etaMinutes}m | risk +
            {active.rerouteOption.riskPenaltyMinutes}m
          </div>
        )}
      </div>
      <p className="text-[11px] text-on-surface-muted">{active.advisoryText}</p>
      <CommanderActions active={active} onResolve={onResolve} />
      <div className="text-[10px] font-mono text-on-surface-muted">
        Auto-applies safest option ({active.safestAction}: {explainSafestAction(active)}) on 20 s
        timeout. Other trucks continue moving.
      </div>
    </div>
  );
}
