import type { DecisionAlternative, GeminiCacheSnapshot } from '../types/domain';

/** Verifies every numeric token in an AI-generated why sentence exists in engine inputs. */
export function validateWhySentence(sentence: string, allowedNumbers: number[]): boolean {
  const trimmed = sentence.trim();
  if (!trimmed || trimmed.includes('\u2014')) return false;
  if (/\bcost\b/i.test(trimmed)) return false;

  const matches = trimmed.match(/-?\d+(?:\.\d+)?/g) ?? [];
  for (const token of matches) {
    const val = Number(token);
    if (!Number.isFinite(val)) return false;
    const found = allowedNumbers.some((allowed) => Math.abs(allowed - val) <= 0.05);
    if (!found) return false;
  }
  return true;
}

/** Returns a validated cached AI explanation or deterministic template why-sentence. */
export function getCachedOrTemplateWhy(params: {
  truckName: string;
  chosen: DecisionAlternative;
  rejected: DecisionAlternative[];
  additionalStopsCount: number;
  geminiCache: GeminiCacheSnapshot | null;
}): string {
  const { truckName, chosen, rejected, additionalStopsCount, geminiCache } = params;
  const cacheKey = `${chosen.siteId}:${chosen.item}`;
  const cachedWhy = geminiCache?.decisionWhys[cacheKey];
  const stopSuffix =
    additionalStopsCount > 0
      ? ` Added ${additionalStopsCount} follow-on stop(s) on same load.`
      : '';

  const allowedNumbers = [
    chosen.etaMinutes,
    chosen.cost,
    chosen.siteValue,
    chosen.quantity,
    ...(rejected[0]
      ? [rejected[0].etaMinutes, rejected[0].cost, rejected[0].siteValue, rejected[0].quantity]
      : []),
  ];

  if (
    cachedWhy &&
    rejected.length > 0 &&
    rejected[0].siteId === 'site_benz' &&
    validateWhySentence(cachedWhy, allowedNumbers)
  ) {
    return `${cachedWhy}${stopSuffix}`;
  }
  if (rejected.length === 0) {
    return `${truckName} assigned to ${chosen.siteName} (${chosen.siteTier}) for ${chosen.quantity} ${chosen.item} from ${chosen.supplierName}: ETA ${chosen.etaMinutes.toFixed(1)} min, priority ${chosen.siteValue.toFixed(2)}.${stopSuffix}`;
  }
  const topRejected = rejected[0];
  return `${chosen.siteName} (${chosen.siteTier}, priority ${chosen.siteValue.toFixed(2)}, ETA ${chosen.etaMinutes.toFixed(1)} min) outranked ${topRejected.siteName} (${topRejected.siteTier}, priority ${topRejected.siteValue.toFixed(2)}, ETA ${topRejected.etaMinutes.toFixed(1)} min).${stopSuffix}`;
}
