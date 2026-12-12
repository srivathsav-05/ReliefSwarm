import { computeDemandQuantity } from '../../config/demand';
import type {
  GeminiCacheSnapshot,
  GeminiParsedOrder,
  ReliefSite,
  SupplyItem,
} from '../../types/domain';
import { extractContainerSpec, resolveContainerDemand } from './units';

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

const GENERIC_SITE_TOKENS = new Set([
  'mandal',
  'hospital',
  'shelter',
  'camp',
  'village',
  'depot',
  'relief',
  'school',
  'ward',
  'medical',
  'district',
  'government',
  'general',
  'flood',
  'center',
  'hub',
  'colony',
  'settlement',
  'embankment',
  'east',
  'west',
  'south',
  'north',
]);

/** Matches free-text site names or keywords against known relief sites. */
export function matchKnownSite(rawText: string, sites: ReliefSite[]): ReliefSite | null {
  const lower = rawText.trim().toLowerCase();
  if (!lower) return null;

  for (const s of sites) {
    if (s.name.toLowerCase() === lower || lower.includes(s.name.toLowerCase())) {
      return s;
    }
  }
  for (const entry of SITE_KEYWORDS) {
    if (entry.keywords.some((kw) => lower.includes(kw))) {
      const found = sites.find((s) => s.id === entry.siteId);
      if (found) return found;
    }
  }
  for (const s of sites) {
    const tokens = s.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((tok) => tok.length >= 4 && !GENERIC_SITE_TOKENS.has(tok));
    if (tokens.some((tok) => lower.includes(tok))) {
      return s;
    }
  }
  return null;
}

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

/** Deterministically parses a relief request text with clarification errors for unknown container units. */
export function parseOrderWithClarification(
  text: string,
  sites: ReliefSite[],
  source: 'cache' | 'parser' = 'parser'
): ReliefNeedParseResult {
  const lower = text.toLowerCase();
  const matchedSite = matchKnownSite(lower, sites);
  if (!matchedSite) {
    const examples = sites
      .slice(0, 3)
      .map((s) => s.name)
      .join(', ');
    return {
      ok: false,
      message: examples
        ? `Could not match a known relief site. Include a site name (e.g. ${examples}).`
        : 'Could not match a known relief site.',
    };
  }
  const item = detectItem(lower);
  const urgent = /\b(urgent|critical|emergency|sos|immediate|flooded|trapped)\b/.test(lower);
  // The noun is required: a bare number ("50 food packets") is a container count, not people.
  const peopleMatch = lower.match(
    /\b(\d+)\s*(?:people|persons|residents|patients|families|kids)\b/
  );
  const peopleCount = peopleMatch ? Math.max(1, parseInt(peopleMatch[1], 10)) : 100;
  const resolved = resolveContainerDemand({
    containerSpec: extractContainerSpec(text),
    item,
    peopleCount,
    urgent,
  });
  if (!resolved.ok) return { ok: false, message: resolved.message };

  return {
    ok: true,
    order: {
      siteId: matchedSite.id,
      siteName: matchedSite.name,
      item,
      peopleCount,
      quantity: resolved.quantity,
      urgent,
      note: resolved.unitNote ? `${text.trim()} | ${resolved.unitNote}` : text.trim(),
      unitNote: resolved.unitNote ?? undefined,
      source,
    },
  };
}

/** Deterministically parses a relief request text and computes exact unit quantity, or null if no known site matches or unit needs clarification. */
export function parseOrderDeterministic(
  text: string,
  sites: ReliefSite[],
  source: 'cache' | 'parser' = 'parser'
): GeminiParsedOrder | null {
  const res = parseOrderWithClarification(text, sites, source);
  return res.ok ? res.order : null;
}

const VALID_ITEMS = new Set<SupplyItem>(['Water', 'Medkits', 'Food', 'Blankets']);

/** Validates structured Gemini intake JSON fields without trusting model-invented numbers. */
export function validateGeminiIntakePayload(
  raw: unknown,
  sites: ReliefSite[]
): { site: ReliefSite; item: SupplyItem; people: number; urgent: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.site !== 'string') return null;
  const site = matchKnownSite(obj.site, sites);
  if (!site || !VALID_ITEMS.has(obj.item as SupplyItem)) return null;

  const people = obj.people;
  if (
    typeof people !== 'number' ||
    !Number.isFinite(people) ||
    !Number.isInteger(people) ||
    people < 1 ||
    people > 100_000
  ) {
    return null;
  }

  if (typeof obj.urgent !== 'boolean') return null;
  return { site, item: obj.item as SupplyItem, people, urgent: obj.urgent };
}

export type ReliefNeedParseResult =
  { ok: true; order: GeminiParsedOrder } | { ok: false; message: string };

function lookupCachedOrder(
  key: string,
  sites: ReliefSite[],
  geminiCache: GeminiCacheSnapshot | null
): GeminiParsedOrder | null {
  const cached = geminiCache?.parsedOrders[key];
  if (!cached) return null;
  const site = sites.find((s) => s.id === cached.siteId) ?? matchKnownSite(cached.siteName, sites);
  if (!site) return null;
  const peopleCount =
    typeof cached.peopleCount === 'number' && cached.peopleCount > 0 ? cached.peopleCount : 100;
  return {
    ...cached,
    siteId: site.id,
    siteName: site.name,
    peopleCount,
    quantity: computeDemandQuantity(cached.item, peopleCount, cached.urgent),
    source: 'cache',
  };
}

function buildFallbackOrder(
  text: string,
  sites: ReliefSite[],
  geminiCache: GeminiCacheSnapshot | null
): ReliefNeedParseResult {
  const cached = lookupCachedOrder(normalizeKey(text), sites, geminiCache);
  if (cached) return { ok: true, order: cached };
  return parseOrderWithClarification(text, sites, 'parser');
}

/** Parses a field relief request via Gemini proxy when online, or cache/deterministic parser without guessing unknown sites. */
export async function parseReliefNeedInput(params: {
  text: string;
  sites: ReliefSite[];
  onlineMode: boolean;
  geminiCache: GeminiCacheSnapshot | null;
  onRateLimit: () => void;
}): Promise<ReliefNeedParseResult> {
  const { text, sites, onlineMode, geminiCache, onRateLimit } = params;
  if (!onlineMode) return buildFallbackOrder(text, sites, geminiCache);

  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'parse_order',
        prompt: text,
        context: { availableSites: sites.map((s) => ({ id: s.id, name: s.name, tier: s.tier })) },
      }),
    });
    if (res.status === 429) {
      onRateLimit();
      return buildFallbackOrder(text, sites, geminiCache);
    }
    if (res.ok) {
      const data = (await res.json()) as { text?: string };
      const match = data.text?.match(/\{[\s\S]*\}/);
      if (match) {
        const validated = validateGeminiIntakePayload(JSON.parse(match[0]) as unknown, sites);
        if (validated) {
          const resolved = resolveContainerDemand({
            containerSpec: extractContainerSpec(text),
            item: validated.item,
            peopleCount: validated.people,
            urgent: validated.urgent,
          });
          if (!resolved.ok) return { ok: false, message: resolved.message };
          return {
            ok: true,
            order: {
              siteId: validated.site.id,
              siteName: validated.site.name,
              item: validated.item,
              peopleCount: validated.people,
              quantity: resolved.quantity,
              urgent: validated.urgent,
              note: resolved.unitNote ? `${text.trim()} | ${resolved.unitNote}` : text.trim(),
              unitNote: resolved.unitNote ?? undefined,
              source: 'gemini',
            },
          };
        }
      }
    }
  } catch {
    // Reject invalid Gemini output and fall back to deterministic/cached parser
  }

  return buildFallbackOrder(text, sites, geminiCache);
}
