import { finalizeTruckDispatch } from '../engine/sim/dispatchGate';
import type {
  Agent,
  AgentMessage,
  AgentTickContext,
  RouteAssessmentMessage,
  SupplyProposalMessage,
} from './types';

/** Dispatcher Agent: reconciles SupplyProposals and RouteAssessments, gates confidence, and emits DispatchDecision or Escalation. */
export const dispatcherAgent: Agent = {
  role: 'dispatcher',
  label: 'Dispatcher',

  observe(): void {
    // Dispatcher reconciles inbox proposals and route assessments in act().
  },

  act(ctx: AgentTickContext, inbox: readonly AgentMessage[]): AgentMessage[] {
    const out: AgentMessage[] = [];
    const proposals = inbox.filter((m): m is SupplyProposalMessage => m.kind === 'SupplyProposal');
    const assessments = inbox.filter(
      (m): m is RouteAssessmentMessage => m.kind === 'RouteAssessment'
    );

    for (const prop of proposals) {
      const plan = ctx.assignedPlans.find(
        (p) => p.truck.id === prop.truckId && p.primaryCandidate.alt.orderId === prop.orderId
      );
      if (!plan) continue;
      const assessment = assessments.find((a) => a.threadKey === prop.threadKey);
      const prevLen = ctx.newDecisions.length;

      let dispatcherText = '';
      const res = finalizeTruckDispatch({
        item: plan,
        claimedOrderIndices: ctx.claimedOrderIndices,
        nextSimTime: ctx.nextSimTime,
        lastWeatherPollSimSec: ctx.lastWeatherPollSimSec,
        activeFloods: ctx.activeFloods,
        weatherReadings: ctx.weatherReadings,
        commanderQueue: ctx.commanderQueue,
        geminiCache: ctx.geminiCache,
        decisionCounter: ctx.decisionCounter,
        newDecisions: ctx.newDecisions,
        pushFeed: (agent, _label, message) => {
          if (agent === 'dispatcher') {
            dispatcherText = message;
          }
        },
      });
      ctx.autonomousDelta += res.autonomousDelta;
      ctx.dispatchesDelta += res.dispatchesDelta;
      ctx.decisionCounter = res.decisionCounter;

      const isAutonomous = ctx.newDecisions.length > prevLen;
      let outcomeMsg: AgentMessage;
      if (isAutonomous) {
        const dec = ctx.newDecisions[ctx.newDecisions.length - 1];
        outcomeMsg = {
          id: `disp_${prop.truckId}_${Math.round(ctx.nextSimTime)}`,
          kind: 'DispatchDecision',
          from: 'dispatcher',
          fromLabel: 'Dispatcher',
          simTimeSec: ctx.nextSimTime,
          truckId: prop.truckId,
          orderId: prop.orderId,
          etaMinutes: dec.chosen.etaMinutes,
          confidenceTotal: dec.confidence.total,
          threadKey: prop.threadKey,
          summary: dispatcherText,
        };
        const thread: NonNullable<typeof dec.negotiationThread> = [];
        if (ctx.latestHazardMessage) {
          thread.push({
            role: ctx.latestHazardMessage.from,
            label: ctx.latestHazardMessage.fromLabel,
            kind: ctx.latestHazardMessage.kind,
            summary: ctx.latestHazardMessage.summary,
          });
        }
        thread.push({
          role: prop.from,
          label: prop.fromLabel,
          kind: prop.kind,
          summary: prop.summary,
        });
        if (assessment) {
          thread.push({
            role: assessment.from,
            label: assessment.fromLabel,
            kind: assessment.kind,
            summary: assessment.summary,
          });
        }
        thread.push({
          role: outcomeMsg.from,
          label: outcomeMsg.fromLabel,
          kind: outcomeMsg.kind,
          summary: outcomeMsg.summary,
        });
        dec.negotiationThread = thread;
      } else {
        const queued = ctx.commanderQueue[ctx.commanderQueue.length - 1];
        const reconciledAction =
          assessment?.verdict === 'veto'
            ? queued?.rerouteOption
              ? 'counter_propose'
              : 'escalate'
            : 'escalate';
        outcomeMsg = {
          id: `esc_${prop.truckId}_${Math.round(ctx.nextSimTime)}`,
          kind: 'Escalation',
          from: 'dispatcher',
          fromLabel: 'Dispatcher',
          simTimeSec: ctx.nextSimTime,
          truckId: prop.truckId,
          orderId: prop.orderId,
          reason: queued?.reason ?? 'Human Commander review required',
          reconciledAction,
          threadKey: prop.threadKey,
          summary: dispatcherText,
        };
      }
      out.push(outcomeMsg);
    }

    return out;
  },
};
