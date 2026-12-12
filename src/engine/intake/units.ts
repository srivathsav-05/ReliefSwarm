import { computeDemandQuantity } from '../../config/demand';
import type { SupplyItem } from '../../types/domain';

export interface ContainerSpec {
  count: number;
  containerWord: string;
}

export type ContainerDemandResult =
  | { ok: true; quantity: number; unitNote: string | null }
  | { ok: false; needsClarification: true; message: string };

const CONTAINER_REGEX =
  /\b(\d+)\s+(?:(?:water|food|ration|medkit|medical|emergency|relief|drinking)\s+)?(bottles?|cans?|kits?|blankets?|packets?|boxes?|cartons?|bags?|packs?|sacks?|tins?)\b/i;

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Extracts an explicit numeric container count and word from request text, if present. */
export function extractContainerSpec(text: string): ContainerSpec | null {
  const match = text.match(CONTAINER_REGEX);
  if (!match) return null;
  const count = parseInt(match[1], 10);
  if (!Number.isFinite(count) || count <= 0) return null;
  return { count, containerWord: match[2].toLowerCase() };
}

/** Converts recognized container counts into simulation supply units, or flags unknown containers for clarification. */
export function resolveContainerDemand(params: {
  containerSpec: ContainerSpec | null;
  item: SupplyItem;
  peopleCount: number;
  urgent: boolean;
}): ContainerDemandResult {
  const { containerSpec, item, peopleCount, urgent } = params;
  if (!containerSpec) {
    return {
      ok: true,
      quantity: computeDemandQuantity(item, peopleCount, urgent),
      unitNote: null,
    };
  }

  const { count, containerWord } = containerSpec;
  const units = Math.max(1, Math.ceil(count));

  if (/^bottles?$/.test(containerWord)) {
    const cans = Math.max(1, Math.ceil(count * 0.05));
    return {
      ok: true,
      quantity: cans,
      unitNote: `${count} ${plural(count, 'bottle', 'bottles')} x 1 L = ${cans} ${plural(cans, 'can', 'cans')} (planning assumption)`,
    };
  }
  if (/^cans?$/.test(containerWord)) {
    return {
      ok: true,
      quantity: units,
      unitNote: `${count} ${plural(count, 'can', 'cans')} = ${units} Water ${plural(units, 'unit', 'units')} (planning assumption)`,
    };
  }
  if (/^kits?$/.test(containerWord)) {
    return {
      ok: true,
      quantity: units,
      unitNote: `${count} ${plural(count, 'kit', 'kits')} = ${units} ${item} ${plural(units, 'unit', 'units')} (planning assumption)`,
    };
  }
  if (/^blankets?$/.test(containerWord)) {
    return {
      ok: true,
      quantity: units,
      unitNote: `${count} ${plural(count, 'blanket', 'blankets')} = ${units} Blankets ${plural(units, 'unit', 'units')} (planning assumption)`,
    };
  }
  if (/^packets?$/.test(containerWord) && item === 'Food') {
    return {
      ok: true,
      quantity: units,
      unitNote: `${count} ${plural(count, 'packet', 'packets')} = ${units} Food ration ${plural(units, 'unit', 'units')} (planning assumption)`,
    };
  }

  return {
    ok: false,
    needsClarification: true,
    message: `Needs clarification: '${count} ${containerWord}' is not a standard unit (specify people, cans, bottles, kits, blankets, or food packets). No order added.`,
  };
}
