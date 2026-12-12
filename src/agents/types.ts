import type {
  ActiveFlood,
  AgentRole,
  CommanderRequest,
  DecisionCard,
  GeminiCacheSnapshot,
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
  RouteSnapshot,
  ScenarioRequest,
  SimulationState,
  SupplyItem,
  Truck,
  WeatherHazardReading,
  WeatherSnapshot,
} from '../types/domain';
import type { AssignedTruckPlan, CandidateTrip } from '../engine/sim/dispatchGate';

export type AgentMessageKind =
  | 'HazardUpdate'
  | 'SupplyProposal'
  | 'RouteAssessment'
  | 'DispatchDecision'
  | 'Escalation'
  | 'OperationalNotice';

export interface BaseAgentMessage {
  id: string;
  kind: AgentMessageKind;
  from: AgentRole;
  fromLabel: string;
  simTimeSec: number;
  summary: string;
  threadKey?: string;
}

export interface HazardUpdateMessage extends BaseAgentMessage {
  kind: 'HazardUpdate';
  from: 'weather';
  peakRainMm: number;
  activeFloodCount: number;
}

export interface SupplyProposalMessage extends BaseAgentMessage {
  kind: 'SupplyProposal';
  from: 'triage';
  truckId: string;
  truckName: string;
  orderId: string;
  siteName: string;
  siteTier: string;
  supplierId: string;
  supplierName: string;
  item: SupplyItem;
  quantity: number;
  siteValue: number;
  threadKey: string;
}

export interface RouteAssessmentMessage extends BaseAgentMessage {
  kind: 'RouteAssessment';
  from: 'route';
  truckId: string;
  orderId: string;
  verdict: 'approve' | 'veto' | 'counter_propose';
  reason: string;
  threadKey: string;
}

export interface DispatchDecisionMessage extends BaseAgentMessage {
  kind: 'DispatchDecision';
  from: 'dispatcher';
  truckId: string;
  orderId: string;
  etaMinutes: number;
  confidenceTotal: number;
  threadKey: string;
}

export interface EscalationMessage extends BaseAgentMessage {
  kind: 'Escalation';
  from: 'dispatcher';
  truckId: string;
  orderId: string;
  reason: string;
  reconciledAction: 'counter_propose' | 'escalate' | 'drop';
  threadKey: string;
}

export interface OperationalNoticeMessage extends BaseAgentMessage {
  kind: 'OperationalNotice';
}

export type AgentMessage =
  | HazardUpdateMessage
  | SupplyProposalMessage
  | RouteAssessmentMessage
  | DispatchDecisionMessage
  | EscalationMessage
  | OperationalNoticeMessage;

export interface AgentTickContext {
  prevState: SimulationState;
  dtSimSeconds: number;
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  weatherSnapshot: WeatherSnapshot | null;
  liveWeatherReadings: WeatherHazardReading[] | null;
  geminiCache: GeminiCacheSnapshot | null;
  scenarioRequests: ScenarioRequest[];
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  trucks: Truck[];
  orders: ReliefOrder[];
  triggeredRequestIds: string[];
  commanderQueue: CommanderRequest[];
  rejectedCooldowns: string[];
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
  lastWeatherPollSimSec: number;
  assignedPlans: AssignedTruckPlan[];
  claimedOrderIndices: Set<number>;
  allOptionsByTruck: Map<number, CandidateTrip[]>;
  newDecisions: DecisionCard[];
  decisionCounter: number;
  autonomousDelta: number;
  dispatchesDelta: number;
  trucksCaughtDelta: number;
  latestHazardMessage: HazardUpdateMessage | null;
  pendingVetoFallbacks?: Array<{ veto: RouteAssessmentMessage; fallback: CandidateTrip }>;
}

export interface Agent {
  readonly role: AgentRole;
  readonly label: string;
  observe(ctx: AgentTickContext, inbox?: readonly AgentMessage[]): void;
  act(ctx: AgentTickContext, inbox: readonly AgentMessage[]): AgentMessage[];
}
