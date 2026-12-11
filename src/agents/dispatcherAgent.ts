import { finalizeTruckDispatch } from '../engine/sim/dispatchGate';
import type { AgentThreadMessage } from '../types/domain';
import type {
  Agent,
  AgentMessage,
  AgentTickContext,
  HazardUpdateMessage,
  RouteAssessmentMessage,
  SupplyProposalMessage,
} from './types';

function buildNegotiationThread(
  latestHazard: HazardUpdateMessage | null,
  prop: SupplyProposalMessage,
  assessment: RouteAssessmentMessage | undefined,
  outcome: AgentMessage
): AgentThreadMessage[] {
  const thread: AgentThreadMessage[] = [];
  if (latestHazard) {
    thread.push({
      role: latestHazard.from,
      label: latestHazard.fromLabel,
      kind: latestHazard.kind,
      summary: latestHazard.summary,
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
    role: outcome.from,
    label: outcome.fromLabel,
    kind: outcome.kind,
    summary: outcome.summary,
  });
  return thread;
}

function reconcileProposal(
  ctx: AgentTickContext,
  prop: SupplyProposalMessage,
  assessment: RouteAssessmentMessage | undefined
): AgentMessage | null {
  const plan = ctx.assignedPlans.find(
    (p) => p.truck.id === prop.truckId && p.primaryCandidate.alt.orderId === prop.orderId
  );
  if (!plan) return null;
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
    emitAgentEvent: (agent, _label, message) => {
      if (agent === 'dispatcher') dispatcherText = message;
    },
  });
  ctx.autonomousDelta += res.autonomousDelta;
  ctx.dispatchesDelta += res.dispatchesDelta;
  ctx.decisionCounter = res.decisionCounter;

  if (ctx.newDecisions.length > prevLen) {
    const dec = ctx.newDecisions[ctx.newDecisions.length - 1];
    const outcomeMsg: AgentMessage = {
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
    dec.negotiationThread = buildNegotiationThread(
      ctx.latestHazardMessage,
      prop,
      assessment,
      outcomeMsg
    );
    return outcomeMsg;
  }

  const queued = ctx.commanderQueue[ctx.commanderQueue.length - 1];
  const reconciledAction =
    assessment?.verdict === 'veto'
      ? queued?.rerouteOption
        ? 'counter_propose'
        : 'escalate'
      : 'escalate';
  return {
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

/** Dispatcher Agent: reconciles SupplyProposals and RouteAssessments, gates confidence, and emits DispatchDecision or Escalation. */
export const dispatcherAgent: Agent = {
  role: 'dispatcher',
  label: 'Dispatcher',

  observe(): void {
    // Dispatcher reconciles inbox proposals and route assessments in act().
  },

  act(ctx: AgentTickContext, inbox: readonly AgentMessage[]): AgentMessage[] {
    const proposals = inbox.filter((m): m is SupplyProposalMessage => m.kind === 'SupplyProposal');
    const assessments = inbox.filter(
      (m): m is RouteAssessmentMessage => m.kind === 'RouteAssessment'
    );
    const out: AgentMessage[] = [];
    for (const prop of proposals) {
      const msg = reconcileProposal(
        ctx,
        prop,
        assessments.find((a) => a.threadKey === prop.threadKey)
      );
      if (msg) out.push(msg);
    }
    return out;
  },
};
