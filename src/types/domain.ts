export type SupplyItem = 'Water' | 'Medkits' | 'Food' | 'Blankets';

export const SUPPLY_ITEMS: SupplyItem[] = ['Water', 'Medkits', 'Food', 'Blankets'];

export type SiteTier = 'Hospital' | 'Shelter' | 'Village' | 'Depot';

export type OrderStatus =
  'created' | 'reserved' | 'picked_up' | 'partially_delivered' | 'blocked' | 'delivered';

export type TruckStatus = 'idle' | 'en_route_supplier' | 'loading' | 'en_route_site' | 'holding';

export type AgentRole = 'weather' | 'triage' | 'route' | 'dispatcher';

export type LngLat = [number, number]; // [longitude, latitude] for GeoJSON / Turf / ORS / OSRM
export type LatLng = [number, number]; // [latitude, longitude] for Leaflet

export interface StockMap {
  Water: number;
  Medkits: number;
  Food: number;
  Blankets: number;
}

export interface RegionalSupplier {
  id: string;
  name: string;
  lat: number;
  lng: number;
  stock: StockMap;
  reserved: StockMap;
  initialStock: StockMap;
}

export interface ReliefSite {
  id: string;
  name: string;
  tier: SiteTier;
  lat: number;
  lng: number;
  population: number;
  populationSource?: string;
  exposedPopulation?: number;
  exposedShare?: number;
  severity?: number;
  vulnerable: boolean;
  needs: StockMap;
  delivered: StockMap;
}

export interface TruckStop {
  orderId: string;
  siteId: string;
  item: SupplyItem;
  quantity: number;
  routeKey: string;
  etaMinutes: number;
}

export interface TruckLeg {
  kind: 'to_supplier' | 'to_site';
  fromLabel: string;
  toLabel: string;
  targetId: string;
  routeKey: string;
  variantIndex: number;
  geometry: LngLat[]; // [lng, lat]
  totalDurationSec: number;
  elapsedSec: number;
  etaMinutes: number;
}

export interface Truck {
  id: string;
  name: string;
  lat: number;
  lng: number;
  startLat: number;
  startLng: number;
  capacity: number;
  speedMultiplier: number;
  status: TruckStatus;
  resumeStatus?: Exclude<TruckStatus, 'holding'>;
  currentLocationId: string;
  assignedSupplierId: string | null;
  cargo: StockMap;
  stops: TruckStop[];
  activeLeg: TruckLeg | null;
  loadingRemainingSec: number;
  deliveriesCompleted: number;
  lastGpsReportSimSec: number;
  gpsDropoutUntilSimSec: number;
}

export interface ReliefOrder {
  id: string;
  orderKind?: 'site_delivery' | 'supplier_transfer';
  targetSupplierId?: string;
  siteId: string;
  siteName: string;
  siteTier: SiteTier;
  item: SupplyItem;
  quantity: number;
  reservedQuantity: number;
  fulfilledQuantity: number;
  status: OrderStatus;
  createdAtSimSec: number;
  reservedAtSimSec: number | null;
  pickedUpAtSimSec: number | null;
  deliveredAtSimSec: number | null;
  assignedTruckId: string | null;
  assignedSupplierId: string | null;
  blockedReason?: string;
}

export interface ScenarioRequest {
  id: string;
  triggerAtSimSec: number;
  siteId: string;
  item: SupplyItem;
  quantity: number;
  note: string;
}

export interface DecisionAlternative {
  orderId: string;
  siteId: string;
  siteName: string;
  siteTier: SiteTier;
  supplierId: string;
  supplierName: string;
  item: SupplyItem;
  quantity: number;
  etaMinutes: number;
  riskPenaltyMinutes: number;
  siteValue: number;
  cost: number;
  reasonTag: string;
}

export interface ConfidenceBreakdown {
  total: number;
  margin: number;
  hazardClearance: number;
  dataFreshness: number;
  stockCertainty: number;
}

export interface AgentThreadMessage {
  role: AgentRole;
  label: string;
  kind: string;
  summary: string;
}

export interface DecisionCard {
  id: string;
  simTimeSec: number;
  truckId: string;
  truckName: string;
  chosen: DecisionAlternative;
  additionalStops: Array<{
    siteName: string;
    item: SupplyItem;
    quantity: number;
    etaMinutes: number;
  }>;
  alternatives: DecisionAlternative[];
  confidence: ConfidenceBreakdown;
  autonomous: boolean;
  whyText: string;
  negotiationThread?: AgentThreadMessage[];
}

export interface AgentFeedEntry {
  id: string;
  simTimeSec: number;
  agent: AgentRole;
  agentLabel: string;
  message: string;
}

export interface RouteOption {
  durationSec: number;
  distanceMeters: number;
  geometry: LngLat[]; // [lng, lat]
}

export interface RouteSnapshot {
  generatedAt: string;
  provider: 'ors' | 'osrm';
  requestCount: number;
  pairs: Record<string, RouteOption[]>;
  floodVariants?: Record<string, Record<string, RouteOption | 'blocked'>>;
}

export interface FloodShape {
  id: string;
  name: string;
  description: string;
  coversBudameru: boolean;
  polygon: LngLat[]; // closed ring [lng, lat]
}

export interface ActiveFlood {
  id: string;
  name: string;
  source: 'saved' | 'drawn';
  shapeId?: string;
  polygon: LngLat[];
  createdAtSimSec: number;
}

export interface WeatherSamplePoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  hourlyPrecipitationMm: number[];
}

export interface WeatherSnapshot {
  source: string;
  startIso: string;
  endIso: string;
  times: string[];
  points: WeatherSamplePoint[];
}

export interface WeatherHazardReading {
  pointId: string;
  pointName: string;
  lat: number;
  lng: number;
  precipitationMm: number;
  risk: number; // 0..1
}

export interface GeminiParsedOrder {
  siteId: string;
  siteName: string;
  item: SupplyItem;
  peopleCount: number;
  quantity: number;
  urgent: boolean;
  note: string;
  unitNote?: string;
  source: 'gemini' | 'cache' | 'parser';
}

export interface GeminiCacheSnapshot {
  generatedAt: string;
  model: string;
  parsedOrders: Record<string, GeminiParsedOrder>;
  decisionWhys: Record<string, string>;
  advisories: Record<string, string>;
}

export type CommanderResolution = 'approve' | 'reroute' | 'reject';

export interface CommanderRequest {
  id: string;
  createdAtSimSec: number;
  remainingWallSec: number;
  truckId: string;
  truckName: string;
  reason: string;
  mode: 'dispatch' | 'reroute';
  confidence: ConfidenceBreakdown;
  primaryOption: DecisionAlternative;
  rerouteOption: DecisionAlternative | null;
  rerouteGeometry?: LngLat[];
  rerouteDurationSec?: number;
  rerouteVariantIndex?: number;
  rerouteToSupplierGeometry?: LngLat[];
  rerouteToSupplierDurationSec?: number;
  rerouteToSupplierVariantIndex?: number;
  primaryGeometry: LngLat[];
  primaryDurationSec: number;
  primaryVariantIndex: number;
  toSupplierGeometry?: LngLat[];
  toSupplierDurationSec?: number;
  toSupplierVariantIndex?: number;
  additionalStops: Array<{
    orderId: string;
    siteId: string;
    siteName: string;
    item: SupplyItem;
    quantity: number;
    etaMinutes: number;
  }>;
  safestAction: CommanderResolution;
  advisoryText: string;
}

export interface ScenarioDataSource {
  dataset: string;
  source: string;
  year: string;
  tag: 'real' | 'estimate' | 'Simulated' | 'live';
  detail: string;
}

export interface DischargePoint {
  date: string;
  mandalId: string;
  mandalName: string;
  dischargeM3s: number;
}

export interface ScenarioPack {
  id: string;
  mode: 'scripted' | 'replay';
  title: string;
  district: string;
  eventDates: string;
  mapCenter: LatLng;
  mapZoom: number;
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  trucks: Truck[];
  requests: Array<{
    id: string;
    triggerAtSimSec: number;
    siteId: string;
    item: SupplyItem;
    quantity: number;
    severity?: number;
    note: string;
  }>;
  floodShapes: FloodShape[];
  routes: RouteSnapshot;
  weather: WeatherSnapshot;
  dischargeTimeline: DischargePoint[];
  dataSources: ScenarioDataSource[];
}

export type SimRunState = 'idle' | 'running' | 'paused' | 'completed';

export interface SimulationState {
  runState: SimRunState;
  simTimeSec: number;
  speedMultiplier: number;
  suppliers: RegionalSupplier[];
  sites: ReliefSite[];
  trucks: Truck[];
  orders: ReliefOrder[];
  triggeredRequestIds: string[];
  decisions: DecisionCard[];
  feed: AgentFeedEntry[];
  activeFloods: ActiveFlood[];
  commanderQueue: CommanderRequest[];
  rejectedCooldowns: string[];
  weatherReadings: WeatherHazardReading[];
  weatherSourceLabel: string;
  lastWeatherPollSimSec: number;
  lastUpdateSimSec: number;
  autonomousDispatches: number;
  totalDispatches: number;
  totalReplans: number;
  floodDelayMinutes: number;
  trucksCaughtInFlood: number;
}
