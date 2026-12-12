import { makePairKey } from '../engine/routeLookup';
import type { CandidateTrip } from '../engine/sim/candidateEval';
import { finalizeTruckDispatch } from '../engine/sim/dispatchGate';
import type { AgentThreadMessage } from '../types/domain';
import { requestFallbackSupplierPlan } from './supplyTriageAgent';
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
  reconcileNotice: AgentMessage | undefined,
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
  if (reconcileNotice) {
    thread.push({
      role: reconcileNotice.from,
      label: reconcileNotice.fromLabel,
      kind: reconcileNotice.kind,
      summary: reconcileNotice.summary,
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
  assessment: RouteAssessmentMessage | undefined,
  reconcileNotice: AgentMessage | undefined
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
      reconcileNotice,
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

function applyVetoFallbackSupplier(
  ctx: AgentTickContext,
  vetoMsg: RouteAssessmentMessage,
  fallback: CandidateTrip
): AgentMessage | null {
  const plan = ctx.assignedPlans.find(
    (p) => p.truck.id === vetoMsg.truckId && p.primaryCandidate.alt.orderId === vetoMsg.orderId
  );
  if (!plan || plan.additionalStops.length > 0) return null;

  const prevAlt = plan.primaryCandidate.alt;
  const order = ctx.orders.find((o) => o.id === prevAlt.orderId);
  const oldSup = ctx.suppliers.find((s) => s.id === prevAlt.supplierId);
  if (!order || !oldSup) return null;

  const newQty = Math.min(fallback.deliverableQty, fallback.supplier.stock[order.item]);
  if (newQty <= 0) return null;

  const releaseQty = Math.min(prevAlt.quantity, oldSup.reserved[order.item]);
  oldSup.reserved[order.item] -= releaseQty;
  oldSup.stock[order.item] += releaseQty;

  fallback.supplier.stock[order.item] -= newQty;
  fallback.supplier.reserved[order.item] += newQty;
  fallback.deliverableQty = newQty;
  fallback.alt = { ...fallback.alt, quantity: newQty };
  order.reservedQuantity = Math.max(0, order.reservedQuantity - releaseQty) + newQty;
  order.assignedSupplierId = fallback.supplier.id;

  plan.primaryCandidate = fallback;
  plan.supplier = fallback.supplier;
  plan.truck.assignedSupplierId = fallback.supplier.id;
  if (plan.truck.stops[0]) {
    plan.truck.stops[0] = {
      ...plan.truck.stops[0],
      quantity: newQty,
      routeKey: makePairKey(fallback.supplier.id, order.siteId),
      etaMinutes: Number((fallback.toSiteRoute.option.durationSec / 60).toFixed(1)),
    };
  }
  return {
    id: `reconcile_${plan.truck.id}_${Math.round(ctx.nextSimTime)}`,
    kind: 'OperationalNotice',
    from: 'triage',
    fromLabel: 'Supply & Triage',
    simTimeSec: ctx.nextSimTime,
    threadKey: vetoMsg.threadKey,
    summary: `Fallback supplier selected after veto: ${plan.truck.name} switched from ${oldSup.name} to ${fallback.supplier.name} (${newQty} ${order.item}).`,
  };
}

/** Dispatcher Agent: reconciles SupplyProposals and RouteAssessments, gates confidence, and emits DispatchDecision or Escalation. */
export const dispatcherAgent: Agent = {
  role: 'dispatcher',
  label: 'Dispatcher',

  observe(ctx: AgentTickContext, inbox: readonly AgentMessage[] = []): void {
    const vetos = inbox.filter(
      (m): m is RouteAssessmentMessage => m.kind === 'RouteAssessment' && m.verdict === 'veto'
    );
    const pending: Array<{ veto: RouteAssessmentMessage; fallback: CandidateTrip }> = [];
    for (const veto of vetos) {
      const plan = ctx.assignedPlans.find(
        (p) => p.truck.id === veto.truckId && p.primaryCandidate.alt.orderId === veto.orderId
      );
      if (!plan || plan.additionalStops.length > 0) continue;
      const fallback = requestFallbackSupplierPlan(ctx, plan);
      if (fallback) pending.push({ veto, fallback });
    }
    ctx.pendingVetoFallbacks = pending;
  },

  act(ctx: AgentTickContext, inbox: readonly AgentMessage[]): AgentMessage[] {
    const out: AgentMessage[] = [];
    const fallbackByThread = new Map<string, AgentMessage>();
    for (const item of ctx.pendingVetoFallbacks ?? []) {
      const notice = applyVetoFallbackSupplier(ctx, item.veto, item.fallback);
      if (notice) {
        out.push(notice);
        if (notice.threadKey) fallbackByThread.set(notice.threadKey, notice);
      }
    }
    const proposals = inbox.filter((m): m is SupplyProposalMessage => m.kind === 'SupplyProposal');
    const assessments = inbox.filter(
      (m): m is RouteAssessmentMessage => m.kind === 'RouteAssessment'
    );
    for (const prop of proposals) {
      const msg = reconcileProposal(
        ctx,
        prop,
        assessments.find((a) => a.threadKey === prop.threadKey),
        prop.threadKey ? fallbackByThread.get(prop.threadKey) : undefined
      );
      if (msg) out.push(msg);
    }
    return out;
  },
};
