import { computeDemandQuantity } from '../../config/demand';
import type { SupplyItem } from '../../types/domain';

export interface ContainerSpec {
  count: number;
  containerWord: string;
}

const CONTAINER_REGEX =
  /\b(\d+)\s+(?:(?:water|food|ration|medkit|medical|emergency|relief|drinking)\s+)?(bottles?|cans?|kits?|blankets?|packets?|boxes?|cartons?|bags?|packs?|sacks?|tins?)\b/i;

/** Extracts an explicit numeric container count and word from request text, if present. */
export function extractContainerSpec(text: string): ContainerSpec | null {
  const match = text.match(CONTAINER_REGEX);
  if (!match) return null;
  const count = parseInt(match[1], 10);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count, containerWord: match[2].toLowerCase() };
}

/** Converts recognized container counts (bottle, can, kit, blanket) into simulation supply units, or falls back to people-based math. */
export function resolveContainerDemand(params: {
  containerSpec: ContainerSpec | null;
  item: SupplyItem;
  peopleCount: number;
  urgent: boolean;
}): { quantity: number; unitNote: string | null } {
  const { containerSpec, item, peopleCount, urgent } = params;
  if (!containerSpec) {
    return {
      quantity: computeDemandQuantity(item, peopleCount, urgent),
      unitNote: null,
    };
  }

  const { count, containerWord } = containerSpec;
  if (/^bottles?$/.test(containerWord)) {
    const cans = Math.max(1, Math.ceil(count * 0.05));
    return {
      quantity: cans,
      unitNote: `${count} ${count === 1 ? 'bottle' : 'bottles'} x 1 L = ${cans} ${cans === 1 ? 'can' : 'cans'} (planning assumption)`,
    };
  }
  if (/^cans?$/.test(containerWord)) {
    const cans = Math.max(1, Math.ceil(count));
    return {
      quantity: cans,
      unitNote: `${count} ${count === 1 ? 'can' : 'cans'} = ${cans} Water ${cans === 1 ? 'unit' : 'units'} (planning assumption)`,
    };
  }
  if (/^kits?$/.test(containerWord)) {
    const units = Math.max(1, Math.ceil(count));
    return {
      quantity: units,
      unitNote: `${count} ${count === 1 ? 'kit' : 'kits'} = ${units} ${item} ${units === 1 ? 'unit' : 'units'} (planning assumption)`,
    };
  }
  if (/^blankets?$/.test(containerWord)) {
    const units = Math.max(1, Math.ceil(count));
    return {
      quantity: units,
      unitNote: `${count} ${count === 1 ? 'blanket' : 'blankets'} = ${units} Blankets ${units === 1 ? 'unit' : 'units'} (planning assumption)`,
    };
  }

  const fallbackQty = computeDemandQuantity(item, peopleCount, urgent);
  return {
    quantity: fallbackQty,
    unitNote: `'${containerWord}' not mapped to a standard container; used people-based planning assumption (${peopleCount} people -> ${fallbackQty} ${item})`,
  };
}
