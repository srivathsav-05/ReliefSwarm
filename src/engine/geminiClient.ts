import type {
  DecisionAlternative,
  GeminiCacheSnapshot,
  GeminiParsedOrder,
  ReliefSite,
  SupplyItem,
} from '../types/domain';

function normalizeKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

const SITE_KEYWORDS: Array<{ siteId: string; keywords: string[] }> = [
  { siteId: 'site_ggh', keywords: ['ggh', 'general hospital', 'government hospital'] },
  { siteId: 'site_siddhartha', keywords: ['siddhartha', 'gunadala'] },
  { siteId: 'site_singhnagar', keywords: ['singh nagar', 'ajit singh', 'singhnagar'] },
  { siteId: 'site_payakapuram', keywords: ['payakapuram'] },
  { siteId: 'site_bhavanipuram', keywords: ['bhavanipuram'] },
  { siteId: 'site_krishnalanka', keywords: ['krishnalanka', 'krishna lanka'] },
  { siteId: 'site_nunna', keywords: ['nunna'] },
  { siteId: 'site_jakkapudi', keywords: ['jakkapudi'] },
  { siteId: 'site_ramavarappadu', keywords: ['ramavarappadu'] },
  { siteId: 'site_kanuru', keywords: ['kanuru'] },
  { siteId: 'site_benz', keywords: ['benz circle', 'benz'] },
  { siteId: 'site_patamata', keywords: ['patamata'] },
];

function detectItem(text: string): SupplyItem {
  const lower = text.toLowerCase();
  if (/\b(medkit|medkits|medical|medicine|trauma|first aid|doctor)\b/.test(lower)) {
    return 'Medkits';
  }
  if (/\b(food|ration|rations|meal|meals|rice|biscuit)\b/.test(lower)) {
    return 'Food';
  }
  if (/\b(blanket|blankets|bedding|sheet|sheets|warm)\b/.test(lower)) {
    return 'Blankets';
  }
  return 'Water';
}

export function parseOrderDeterministic(
  text: string,
  sites: ReliefSite[],
  source: 'cache' | 'parser' = 'parser'
): GeminiParsedOrder {
  const lower = text.toLowerCase();
  let matchedSite = sites[2] ?? sites[0]; // default shelter if unnamed

  for (const entry of SITE_KEYWORDS) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      const found = sites.find((s) => s.id === entry.siteId);
      if (found) {
        matchedSite = found;
        break;
      }
    }
  }

  const item = detectItem(lower);
  const urgent = /\b(urgent|critical|emergency|sos|immediate|flooded|trapped)\b/.test(lower);

  // Extract people or explicit unit count
  const peopleMatch = lower.match(/(\d+)\s*(people|persons|residents|patients|families|kids)/);
  const unitsMatch = lower.match(/(\d+)\s*(units|liters|litres|kits|packets|blankets|medkits|bottles)?/);
  let quantity = 80;

  if (peopleMatch) {
    const count = parseInt(peopleMatch[1], 10);
    // ~0.4 relief units per person, clamped to practical truck range 30..200
    quantity = Math.min(200, Math.max(30, Math.round(count * 0.4)));
  } else if (unitsMatch) {
    const rawNum = parseInt(unitsMatch[1], 10);
    if (Number.isFinite(rawNum) && rawNum > 0) {
      quantity = Math.min(200, Math.max(20, rawNum));
    }
  }

  return {
    siteId: matchedSite.id,
    siteName: matchedSite.name,
    item,
    quantity,
    urgent,
    note: text.trim(),
    source,
  };
}

export async function parseReliefNeedInput(params: {
  text: string;
  sites: ReliefSite[];
  onlineMode: boolean;
  geminiCache: GeminiCacheSnapshot | null;
  onRateLimit: () => void;
}): Promise<GeminiParsedOrder> {
  const { text, sites, onlineMode, geminiCache, onRateLimit } = params;
  const key = normalizeKey(text);

  if (!onlineMode) {
    const cached = geminiCache?.parsedOrders[key];
    if (cached) return { ...cached, source: 'cache' };
    return parseOrderDeterministic(text, sites, 'parser');
  }

  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'parse_order',
        prompt: text,
        context: {
          availableSites: sites.map((s) => ({ id: s.id, name: s.name, tier: s.tier })),
        },
      }),
    });

    if (res.status === 429) {
      onRateLimit();
      const cached = geminiCache?.parsedOrders[key];
      return cached ? { ...cached, source: 'cache' } : parseOrderDeterministic(text, sites, 'parser');
    }

    if (!res.ok) {
      return parseOrderDeterministic(text, sites, 'parser');
    }

    const data = (await res.json()) as { text?: string };
    const match = data.text?.match(/\{[\s\S]*\}/);
    if (match) {
      const parsed = JSON.parse(match[0]) as {
        siteName?: string;
        item?: string;
        quantity?: number;
        urgent?: boolean;
      };
      const base = parseOrderDeterministic(`${parsed.siteName ?? ''} ${text}`, sites, 'parser');
      const validItem: SupplyItem =
        parsed.item === 'Water' ||
        parsed.item === 'Medkits' ||
        parsed.item === 'Food' ||
        parsed.item === 'Blankets'
          ? parsed.item
          : base.item;
      const validQty =
        typeof parsed.quantity === 'number' && Number.isFinite(parsed.quantity)
          ? Math.min(200, Math.max(20, Math.round(parsed.quantity)))
          : base.quantity;
      return {
        siteId: base.siteId,
        siteName: base.siteName,
        item: validItem,
        quantity: validQty,
        urgent: Boolean(parsed.urgent ?? base.urgent),
        note: text.trim(),
        source: 'gemini',
      };
    }
  } catch {
    // Fall back gracefully
  }

  const cached = geminiCache?.parsedOrders[key];
  return cached ? { ...cached, source: 'cache' } : parseOrderDeterministic(text, sites, 'parser');
}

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
    additionalStopsCount > 0 ? ` Added ${additionalStopsCount} follow-on stop(s) on same load.` : '';

  if (cachedWhy && rejected.length > 0 && rejected[0].siteId === 'site_benz') {
    return `${cachedWhy}${stopSuffix}`;
  }
  if (rejected.length === 0) {
    return `${truckName} assigned to ${chosen.siteName} (${chosen.siteTier}) for ${chosen.quantity} ${chosen.item} from ${chosen.supplierName}: ETA ${chosen.etaMinutes.toFixed(1)} min, siteValue ${chosen.siteValue.toFixed(2)}, cost ${chosen.cost.toFixed(1)}.${stopSuffix}`;
  }
  const topRejected = rejected[0];
  return `${chosen.siteName} (${chosen.siteTier}, value ${chosen.siteValue.toFixed(2)}, ETA ${chosen.etaMinutes.toFixed(1)} min, cost ${chosen.cost.toFixed(1)}) outranked ${topRejected.siteName} (${topRejected.siteTier}, value ${topRejected.siteValue.toFixed(2)}, ETA ${topRejected.etaMinutes.toFixed(1)} min, cost ${topRejected.cost.toFixed(1)}).${stopSuffix}`;
}
