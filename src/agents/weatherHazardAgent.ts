import { advanceTrucks } from '../engine/sim/movement';
import { triggerScheduledRequests } from '../engine/sim/orders';
import { updateTelemetry } from '../engine/sim/telemetry';
import type { Agent, AgentMessage, AgentTickContext, HazardUpdateMessage } from './types';

/** Weather & Hazard Agent: monitors rainfall/flood telemetry and ingests incoming field requests. */
export const weatherHazardAgent: Agent = {
  role: 'weather',
  label: 'Weather & Hazard',

  observe(ctx: AgentTickContext): void {
    const polledMessages: AgentMessage[] = [];
    const { weatherReadings, lastWeatherPollSimSec } = updateTelemetry({
      prevState: ctx.prevState,
      nextSimTime: ctx.nextSimTime,
      trucks: ctx.trucks,
      weatherSnapshot: ctx.weatherSnapshot,
      liveWeatherReadings: ctx.liveWeatherReadings,
      emitAgentEvent: (_agent, _label, message) => {
        const peakRain = ctx.weatherReadings.reduce((m, r) => Math.max(m, r.precipitationMm), 0);
        const msg: HazardUpdateMessage = {
          id: `haz_${Math.round(ctx.nextSimTime)}`,
          kind: 'HazardUpdate',
          from: 'weather',
          fromLabel: 'Weather & Hazard',
          simTimeSec: ctx.nextSimTime,
          peakRainMm: peakRain,
          activeFloodCount: ctx.activeFloods.length,
          summary: message,
        };
        polledMessages.push(msg);
      },
    });
    ctx.weatherReadings = weatherReadings;
    ctx.lastWeatherPollSimSec = lastWeatherPollSimSec;

    const peakRain = weatherReadings.reduce((m, r) => Math.max(m, r.precipitationMm), 0);
    ctx.latestHazardMessage =
      polledMessages[0]?.kind === 'HazardUpdate'
        ? polledMessages[0]
        : {
            id: `haz_snap_${Math.round(ctx.nextSimTime)}`,
            kind: 'HazardUpdate',
            from: 'weather',
            fromLabel: 'Weather & Hazard',
            simTimeSec: ctx.nextSimTime,
            peakRainMm: peakRain,
            activeFloodCount: ctx.activeFloods.length,
            summary:
              ctx.activeFloods.length > 0
                ? `${ctx.activeFloods.length} active flood zone(s); peak rain ${peakRain.toFixed(1)} mm/h.`
                : `Monitoring ${weatherReadings.length} sensors; peak rain ${peakRain.toFixed(1)} mm/h.`,
          };
    ctx.allOptionsByTruck.clear();
    (ctx as { _weatherObserveMsgs?: AgentMessage[] })._weatherObserveMsgs = polledMessages;
  },

  act(ctx: AgentTickContext): AgentMessage[] {
    const out: AgentMessage[] = [
      ...((ctx as { _weatherObserveMsgs?: AgentMessage[] })._weatherObserveMsgs ?? []),
    ];

    triggerScheduledRequests({
      scenarioRequests: ctx.scenarioRequests,
      nextSimTime: ctx.nextSimTime,
      triggeredRequestIds: ctx.triggeredRequestIds,
      sites: ctx.sites,
      suppliers: ctx.suppliers,
      orders: ctx.orders,
      snapshot: ctx.snapshot,
      activeFloods: ctx.activeFloods,
      weatherReadings: ctx.weatherReadings,
      emitAgentEvent: (agent, agentLabel, message) => {
        out.push({
          id: `req_${out.length + 1}_${Math.round(ctx.nextSimTime)}`,
          kind: 'OperationalNotice',
          from: agent,
          fromLabel: agentLabel,
          simTimeSec: ctx.nextSimTime,
          summary: message,
        });
      },
    });

    ctx.trucksCaughtDelta = advanceTrucks({
      trucks: ctx.trucks,
      suppliers: ctx.suppliers,
      sites: ctx.sites,
      orders: ctx.orders,
      dtSimSeconds: ctx.dtSimSeconds,
      nextSimTime: ctx.nextSimTime,
      snapshot: ctx.snapshot,
      activeFloods: ctx.activeFloods,
      weatherReadings: ctx.weatherReadings,
      emitAgentEvent: (agent, agentLabel, message) => {
        out.push({
          id: `mov_${out.length + 1}_${Math.round(ctx.nextSimTime)}`,
          kind: 'OperationalNotice',
          from: agent,
          fromLabel: agentLabel,
          simTimeSec: ctx.nextSimTime,
          summary: message,
        });
      },
    });

    return out;
  },
};
