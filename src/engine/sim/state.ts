import {
  INITIAL_SITES,
  INITIAL_SUPPLIERS,
  INITIAL_TRUCKS,
} from '../../data/vijayawada';
import type {
  RegionalSupplier,
  ReliefSite,
  ScenarioPack,
  SimulationState,
  StockMap,
  Truck,
} from '../../types/domain';

function cloneStock(stock: StockMap): StockMap {
  return { ...stock };
}

/** Clones a RegionalSupplier including its stock maps. */
export function cloneSupplier(sup: RegionalSupplier): RegionalSupplier {
  return {
    ...sup,
    stock: cloneStock(sup.stock),
    reserved: cloneStock(sup.reserved),
    initialStock: cloneStock(sup.initialStock),
  };
}

/** Clones a ReliefSite including its needs and delivered maps. */
export function cloneSite(site: ReliefSite): ReliefSite {
  return {
    ...site,
    needs: cloneStock(site.needs),
    delivered: cloneStock(site.delivered),
  };
}

/** Clones a Truck including cargo, planned stops, and active leg geometry. */
export function cloneTruck(truck: Truck): Truck {
  return {
    ...truck,
    cargo: cloneStock(truck.cargo),
    stops: truck.stops.map((s) => ({ ...s })),
    activeLeg: truck.activeLeg
      ? {
          ...truck.activeLeg,
          geometry: truck.activeLeg.geometry.map((pt) => [pt[0], pt[1]]),
        }
      : null,
  };
}

/** Formats simulation seconds as HH:MM:SS. */
export function formatSimTime(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Creates the initial IDLE simulation state from an optional ScenarioPack or Vijayawada seed. */
export function createInitialSimulationState(scenario?: ScenarioPack): SimulationState {
  return {
    runState: 'idle',
    simTimeSec: 0,
    speedMultiplier: 1,
    suppliers: (scenario ? scenario.suppliers : INITIAL_SUPPLIERS).map(cloneSupplier),
    sites: (scenario ? scenario.sites : INITIAL_SITES).map(cloneSite),
    trucks: (scenario ? scenario.trucks : INITIAL_TRUCKS).map(cloneTruck),
    orders: [],
    triggeredRequestIds: [],
    decisions: [],
    feed: [],
    activeFloods: [],
    commanderQueue: [],
    rejectedCooldowns: [],
    weatherReadings: [],
    weatherSourceLabel: scenario
      ? scenario.weather.source
      : 'Rainfall: Open-Meteo archive, 31 Aug - 2 Sep 2024',
    lastWeatherPollSimSec: 0,
    lastUpdateSimSec: 0,
    autonomousDispatches: 0,
    totalDispatches: 0,
    totalReplans: 0,
    floodDelayMinutes: 0,
    trucksCaughtInFlood: 0,
  };
}

/** Sums total units currently loaded in a truck's cargo hold. */
export function totalCargo(cargo: StockMap): number {
  return cargo.Water + cargo.Medkits + cargo.Food + cargo.Blankets;
}

/** Resolves coordinates for a supplier, site, or fallback truck position by node ID. */
export function findNodeCoords(
  nodeId: string,
  suppliers: RegionalSupplier[],
  sites: ReliefSite[],
  truck: Truck
): { lat: number; lng: number } {
  const sup = suppliers.find((s) => s.id === nodeId);
  if (sup) return { lat: sup.lat, lng: sup.lng };
  const site = sites.find((s) => s.id === nodeId);
  if (site) return { lat: site.lat, lng: site.lng };
  return { lat: truck.lat, lng: truck.lng };
}
