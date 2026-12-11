import {
  TRANSFER_BATCH_MAX,
  TRANSFER_MIN_KEEP,
  TRANSFER_MIN_SIM_TIME_SEC,
  TRANSFER_SHORTAGE_THRESHOLD,
  TRANSFER_SURPLUS_THRESHOLD,
} from '../../config/weights';
import {
  SUPPLY_ITEMS,
  type ActiveFlood,
  type RegionalSupplier,
  type ReliefOrder,
  type RouteSnapshot,
  type SupplyItem,
  type Truck,
  type WeatherHazardReading,
} from '../../types/domain';
import { makePairKey } from '../routeLookup';
import { selectSafeRouteOption } from './routing';
import { totalCargo } from './state';

export interface CreatedTransferInfo {
  orderId: string;
  truckName: string;
  item: SupplyItem;
  quantity: number;
  fromName: string;
  toName: string;
}

function findTransferPair(
  suppliers: RegionalSupplier[],
  orders: ReliefOrder[]
): { shortSup: RegionalSupplier; surplusSup: RegionalSupplier; item: SupplyItem } | null {
  for (const item of SUPPLY_ITEMS) {
    const shortSup = suppliers.find((s) => s.stock[item] <= TRANSFER_SHORTAGE_THRESHOLD);
    const surplusSup = suppliers.find((s) => s.stock[item] >= TRANSFER_SURPLUS_THRESHOLD);
    if (!shortSup || !surplusSup || shortSup.id === surplusSup.id) continue;
    const alreadyOpen = orders.some(
      (o) =>
        o.orderKind === 'supplier_transfer' &&
        o.targetSupplierId === shortSup.id &&
        o.item === item &&
        o.status !== 'delivered'
    );
    if (!alreadyOpen) return { shortSup, surplusSup, item };
  }
  return null;
}

function dispatchTransferOrder(params: {
  idleTruck: Truck;
  surplusSup: RegionalSupplier;
  shortSup: RegionalSupplier;
  item: SupplyItem;
  qty: number;
  legToSrc: NonNullable<ReturnType<typeof selectSafeRouteOption>>;
  legToDst: NonNullable<ReturnType<typeof selectSafeRouteOption>>;
  orders: ReliefOrder[];
  nextSimTime: number;
}): CreatedTransferInfo {
  const { idleTruck, surplusSup, shortSup, item, qty, legToSrc, legToDst, orders, nextSimTime } =
    params;
  const transferNum = orders.filter((o) => o.orderKind === 'supplier_transfer').length + 1;
  const orderId = `trf_${String(transferNum).padStart(2, '0')}`;
  surplusSup.stock[item] -= qty;
  surplusSup.reserved[item] += qty;

  orders.push({
    id: orderId,
    orderKind: 'supplier_transfer',
    targetSupplierId: shortSup.id,
    siteId: shortSup.id,
    siteName: `Transfer -> ${shortSup.name}`,
    siteTier: 'Depot',
    item,
    quantity: qty,
    reservedQuantity: qty,
    fulfilledQuantity: 0,
    status: 'reserved',
    createdAtSimSec: nextSimTime,
    reservedAtSimSec: nextSimTime,
    pickedUpAtSimSec: null,
    deliveredAtSimSec: null,
    assignedTruckId: idleTruck.id,
    assignedSupplierId: surplusSup.id,
  });

  idleTruck.status = 'en_route_supplier';
  idleTruck.assignedSupplierId = surplusSup.id;
  idleTruck.stops = [
    {
      orderId,
      siteId: shortSup.id,
      item,
      quantity: qty,
      routeKey: makePairKey(surplusSup.id, shortSup.id),
      etaMinutes: Number((legToDst.option.durationSec / 60).toFixed(1)),
    },
  ];
  idleTruck.activeLeg = {
    kind: 'to_supplier',
    fromLabel: idleTruck.name,
    toLabel: surplusSup.name,
    targetId: surplusSup.id,
    routeKey: makePairKey(idleTruck.currentLocationId, surplusSup.id),
    variantIndex: legToSrc.variantIndex,
    geometry: legToSrc.option.geometry,
    totalDurationSec: legToSrc.option.durationSec,
    elapsedSec: 0,
    etaMinutes: Number((legToSrc.option.durationSec / 60).toFixed(1)),
  };

  return {
    orderId,
    truckName: idleTruck.name,
    item,
    quantity: qty,
    fromName: surplusSup.name,
    toName: shortSup.name,
  };
}

function selectTransferLeg(
  snapshot: RouteSnapshot | null,
  fromId: string,
  toId: string,
  fromCoords: { lat: number; lng: number },
  toCoords: { lat: number; lng: number },
  activeFloods: ActiveFlood[],
  weatherReadings: WeatherHazardReading[]
) {
  return (
    selectSafeRouteOption(
      snapshot,
      fromId,
      toId,
      fromCoords,
      toCoords,
      activeFloods,
      weatherReadings
    ) ??
    selectSafeRouteOption(null, fromId, toId, fromCoords, toCoords, activeFloods, weatherReadings)
  );
}

/** Creates and dispatches a supplier-to-supplier transfer order when an item is short at one supplier and in surplus at another. */
export function planSupplierTransfers(params: {
  trucks: Truck[];
  suppliers: RegionalSupplier[];
  orders: ReliefOrder[];
  assignedTruckIds: Set<string>;
  nextSimTime: number;
  snapshot: RouteSnapshot | null;
  activeFloods: ActiveFlood[];
  weatherReadings: WeatherHazardReading[];
}): CreatedTransferInfo[] {
  const {
    trucks,
    suppliers,
    orders,
    assignedTruckIds,
    nextSimTime,
    snapshot,
    activeFloods,
    weatherReadings,
  } = params;
  if (!snapshot || nextSimTime < TRANSFER_MIN_SIM_TIME_SEC) return [];
  const idleTruck = trucks.find(
    (t) => t.status === 'idle' && totalCargo(t.cargo) === 0 && !assignedTruckIds.has(t.id)
  );
  if (!idleTruck) return [];
  const pair = findTransferPair(suppliers, orders);
  if (!pair) return [];
  const { shortSup, surplusSup, item } = pair;
  const qty = Math.min(
    TRANSFER_BATCH_MAX,
    surplusSup.stock[item] - TRANSFER_MIN_KEEP,
    idleTruck.capacity
  );
  if (qty < 20) return [];

  const legToSrc = selectTransferLeg(
    snapshot,
    idleTruck.currentLocationId,
    surplusSup.id,
    { lat: idleTruck.lat, lng: idleTruck.lng },
    { lat: surplusSup.lat, lng: surplusSup.lng },
    activeFloods,
    weatherReadings
  );
  const legToDst = legToSrc
    ? selectTransferLeg(
        snapshot,
        surplusSup.id,
        shortSup.id,
        { lat: surplusSup.lat, lng: surplusSup.lng },
        { lat: shortSup.lat, lng: shortSup.lng },
        activeFloods,
        weatherReadings
      )
    : null;
  if (!legToSrc || !legToDst) return [];

  return [
    dispatchTransferOrder({
      idleTruck,
      surplusSup,
      shortSup,
      item,
      qty,
      legToSrc,
      legToDst,
      orders,
      nextSimTime,
    }),
  ];
}
