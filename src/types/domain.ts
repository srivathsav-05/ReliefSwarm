export type SupplyItem = 'Water' | 'Medkits' | 'Food' | 'Blankets';

export const SUPPLY_ITEMS: SupplyItem[] = ['Water', 'Medkits', 'Food', 'Blankets'];

export type SiteTier = 'Hospital' | 'Shelter' | 'Village' | 'Depot';

export type OrderStatus =
  | 'created'
  | 'reserved'
  | 'picked_up'
  | 'partially_delivered'
  | 'delivered';

export type TruckStatus = 'idle' | 'en_route_supplier' | 'loading' | 'en_route_site';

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
  currentLocationId: string;
  assignedSupplierId: string | null;
  cargo: StockMap;
  stops: TruckStop[];
  activeLeg: TruckLeg | null;
  loadingRemainingSec: number;
  deliveriesCompleted: number;
}

export interface ReliefOrder {
  id: string;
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
  lastUpdateSimSec: number;
  autonomousDispatches: number;
  totalDispatches: number;
}
