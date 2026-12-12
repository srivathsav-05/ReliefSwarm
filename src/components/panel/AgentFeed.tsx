import { memo } from 'react';
import { formatSimTime } from '../../engine/simulator';
import type { AgentFeedEntry, AgentRole } from '../../types/domain';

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

export const AgentFeed = memo(function AgentFeed({ feed }: { feed: AgentFeedEntry[] }) {
  return (
    <section className="rounded bg-surface border border-outline p-grid-2 space-y-grid-1">
      <div className="flex items-center justify-between">
        <span className="font-label text-section-label uppercase text-on-surface-muted">
          Agent Negotiation Feed
        </span>
        <span className="font-mono text-mono-sm text-on-surface-muted">
          {feed.length} {feed.length === 1 ? 'event' : 'events'}
        </span>
      </div>

      {feed.length === 0 ? (
        <p className="text-body-sm text-on-surface-muted">Agent feed is empty while IDLE.</p>
      ) : (
        <div
          role="log"
          aria-label="Agent Negotiation Feed"
          aria-live="off"
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable log container needs keyboard focus for scrolling
          tabIndex={0}
          className="space-y-1.5 max-h-[240px] overflow-y-auto pr-1"
        >
          {feed.map((entry) => {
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
  );
});
