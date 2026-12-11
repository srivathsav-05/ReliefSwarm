import { FEED_MAX_ENTRIES } from '../config/weights';
import type { AgentFeedEntry, AgentRole, AgentThreadMessage } from '../types/domain';
import type { AgentMessage } from './types';

/** Deterministic in-tick message bus recording all agent messages in FIFO order. */
export class InTickMessageBus {
  private readonly messages: AgentMessage[] = [];
  private seq = 0;

  /** Allocates a unique deterministic message id within the tick. */
  nextId(prefix: string, simTimeSec: number): string {
    this.seq += 1;
    return `${prefix}_${this.seq}_${Math.round(simTimeSec)}`;
  }

  /** Appends a message to the bus in deterministic order. */
  publish(message: AgentMessage): void {
    this.messages.push(message);
  }

  /** Appends a batch of messages to the bus. */
  publishAll(messages: readonly AgentMessage[]): void {
    for (const msg of messages) {
      this.messages.push(msg);
    }
  }

  /** Returns all messages recorded during this tick. */
  getAll(): readonly AgentMessage[] {
    return this.messages;
  }

  /** Returns messages relevant to a specific agent role. */
  getInbox(role: AgentRole): AgentMessage[] {
    if (role === 'weather') return [];
    if (role === 'triage') {
      return this.messages.filter((m) => m.kind === 'HazardUpdate');
    }
    if (role === 'route') {
      return this.messages.filter((m) => m.kind === 'SupplyProposal' || m.kind === 'HazardUpdate');
    }
    return this.messages.filter(
      (m) =>
        m.kind === 'HazardUpdate' || m.kind === 'SupplyProposal' || m.kind === 'RouteAssessment'
    );
  }

  /** Returns the full negotiation thread for a dispatch key, including the latest HazardUpdate. */
  getThread(threadKey: string, latestHazard: AgentMessage | null): AgentThreadMessage[] {
    const threadMsgs: AgentMessage[] = [];
    if (latestHazard) {
      threadMsgs.push(latestHazard);
    }
    for (const msg of this.messages) {
      if (msg.threadKey === threadKey) {
        threadMsgs.push(msg);
      }
    }
    return threadMsgs.map((m) => ({
      role: m.from,
      label: m.fromLabel,
      kind: m.kind,
      summary: m.summary,
    }));
  }

  /** Publishes a typed bus event from an agent or simulation subsystem. */
  publishEvent(agent: AgentRole, agentLabel: string, simTimeSec: number, message: string): void {
    const id = this.nextId(`evt_${agent}`, simTimeSec);
    if (agent === 'weather') {
      this.publish({
        id,
        kind: 'HazardUpdate',
        from: 'weather',
        fromLabel: agentLabel,
        simTimeSec,
        peakRainMm: 0,
        activeFloodCount: 0,
        summary: message,
      });
      return;
    }
    this.publish({
      id,
      kind: 'OperationalNotice',
      from: agent,
      fromLabel: agentLabel,
      simTimeSec,
      summary: message,
    });
  }

  /** Converts recorded bus messages into Agent Negotiation Feed entries. */
  toFeedEntries(feedCounterStart: number): AgentFeedEntry[] {
    let counter = feedCounterStart;
    return this.messages.map((m) => {
      counter += 1;
      return {
        id: `feed_${counter}_${Math.round(m.simTimeSec)}`,
        simTimeSec: m.simTimeSec,
        agent: m.from,
        agentLabel: m.fromLabel,
        message: m.summary,
      };
    });
  }

  /** Prepends bus feed entries (newest first) onto previous feed entries within FEED_MAX_ENTRIES. */
  toPrependedFeed(prevFeed: readonly AgentFeedEntry[]): AgentFeedEntry[] {
    const entries = this.toFeedEntries(prevFeed.length);
    return [...entries.reverse(), ...prevFeed].slice(0, FEED_MAX_ENTRIES);
  }
}
