import type {
  RegionalSupplier,
  ReliefOrder,
  ReliefSite,
} from '../../types/domain';
import { SUPPLY_ITEMS } from '../../types/domain';
import { computeSiteValue } from '../cost';

/** Computes per-order allocation caps using the hospital-first scarcity rule. */
export function computeScarcityOrderCaps(
  orders: ReliefOrder[],
  openOrderIndices: number[],
  sites: ReliefSite[],
  suppliers: RegionalSupplier[],
  simTimeSec: number
): Map<number, number> {
  const caps = new Map<number, number>();

  for (const item of SUPPLY_ITEMS) {
    const matchingIndices = openOrderIndices.filter((idx) => orders[idx].item === item);
    if (matchingIndices.length === 0) continue;

    const totalAvail = suppliers.reduce((sum, s) => sum + s.stock[item], 0);
    const totalNeed = matchingIndices.reduce((sum, idx) => {
      const o = orders[idx];
      return sum + (o.quantity - o.fulfilledQuantity - o.reservedQuantity);
    }, 0);

    if (totalAvail >= totalNeed) {
      for (const idx of matchingIndices) {
        const o = orders[idx];
        caps.set(idx, o.quantity - o.fulfilledQuantity - o.reservedQuantity);
      }
      continue;
    }

    const hospitalIndices = matchingIndices.filter((idx) => orders[idx].siteTier === 'Hospital');
    const otherIndices = matchingIndices.filter((idx) => orders[idx].siteTier !== 'Hospital');

    const hospitalNeed = hospitalIndices.reduce((sum, idx) => {
      const o = orders[idx];
      return sum + (o.quantity - o.fulfilledQuantity - o.reservedQuantity);
    }, 0);

    for (const idx of hospitalIndices) {
      const o = orders[idx];
      caps.set(idx, o.quantity - o.fulfilledQuantity - o.reservedQuantity);
    }

    const remainderForOthers = Math.max(0, totalAvail - hospitalNeed);
    if (remainderForOthers === 0) {
      for (const idx of otherIndices) {
        caps.set(idx, 0);
      }
      continue;
    }

    const weights = otherIndices.map((idx) => {
      const o = orders[idx];
      const site = sites.find((s) => s.id === o.siteId);
      const waitMin = Math.max(0, (simTimeSec - o.createdAtSimSec) / 60);
      return site ? computeSiteValue(site.tier, site.vulnerable, o.item, waitMin) : 0.2;
    });
    const sumWeights = weights.reduce((a, b) => a + b, 0) || 1;

    otherIndices.forEach((idx, i) => {
      const o = orders[idx];
      const remNeed = o.quantity - o.fulfilledQuantity - o.reservedQuantity;
      const proportional = Math.floor(remainderForOthers * (weights[i] / sumWeights));
      caps.set(idx, Math.min(remNeed, Math.max(proportional, remainderForOthers >= 20 ? 20 : 1)));
    });
  }

  return caps;
}
