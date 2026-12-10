import { computeDemandQuantity } from '../config/demand';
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

/** Deterministically parses a relief request text and computes exact unit quantity, or null if no known site matches. */
export function parseOrderDeterministic(
  text: string,
  sites: ReliefSite[],
  source: 'cache' | 'parser' = 'parser'
): GeminiParsedOrder | null {
  const lower = text.toLowerCase();
  const matchedSite = matchKnownSite(lower, sites);
  if (!matchedSite) return null;
  const item = detectItem(lower);
  const urgent = /\b(urgent|critical|emergency|sos|immediate|flooded|trapped)\b/.test(lower);

  const peopleMatch = lower.match(/(\d+)\s*(people|persons|residents|patients|families|kids)?/);
  const peopleCount = peopleMatch ? Math.max(1, parseInt(peopleMatch[1], 10)) : 100;
  const quantity = computeDemandQuantity(item, peopleCount, urgent);

  return {
    siteId: matchedSite.id,
    siteName: matchedSite.name,
    item,
    peopleCount,
    quantity,
    urgent,
    note: text.trim(),
    source,
  };
}

/** Validates structured Gemini intake JSON fields without trusting model-invented numbers. */
export function validateGeminiIntakePayload(
  raw: unknown,
  sites: ReliefSite[]
): { site: ReliefSite; item: SupplyItem; people: number; urgent: boolean } | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.site !== 'string') return null;
  const site = matchKnownSite(obj.site, sites);
  if (!site) return null;

  if (
    obj.item !== 'Water' &&
    obj.item !== 'Medkits' &&
    obj.item !== 'Food' &&
    obj.item !== 'Blankets'
  ) {
    return null;
  }

  if (
    typeof obj.people !== 'number' ||
    !Number.isFinite(obj.people) ||
    !Number.isInteger(obj.people) ||
    obj.people < 1 ||
    obj.people > 100_000
  ) {
    return null;
  }

  if (typeof obj.urgent !== 'boolean') return null;

  return {
    site,
    item: obj.item,
    people: obj.people,
    urgent: obj.urgent,
  };
}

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

export type ReliefNeedParseResult =
  { ok: true; order: GeminiParsedOrder } | { ok: false; message: string };

/** Parses a field relief request via Gemini proxy when online, or cache/deterministic parser without guessing unknown sites. */
export async function parseReliefNeedInput(params: {
  text: string;
  sites: ReliefSite[];
  onlineMode: boolean;
  geminiCache: GeminiCacheSnapshot | null;
  onRateLimit: () => void;
}): Promise<ReliefNeedParseResult> {
  const { text, sites, onlineMode, geminiCache, onRateLimit } = params;
  const key = normalizeKey(text);

  const fromCache = (): GeminiParsedOrder | null => {
    const cached = geminiCache?.parsedOrders[key];
    if (!cached) return null;
    const site =
      sites.find((s) => s.id === cached.siteId) ?? matchKnownSite(cached.siteName, sites);
    if (!site) return null;
    const peopleCount =
      typeof cached.peopleCount === 'number' && cached.peopleCount > 0 ? cached.peopleCount : 100;
    const quantity = computeDemandQuantity(cached.item, peopleCount, cached.urgent);
    return {
      ...cached,
      siteId: site.id,
      siteName: site.name,
      peopleCount,
      quantity,
      source: 'cache',
    };
  };

  const fallbackOrder = (): ReliefNeedParseResult => {
    const order = fromCache() ?? parseOrderDeterministic(text, sites, 'parser');
    if (!order) {
      return {
        ok: false,
        message:
          'Could not match a known relief site. Include a site name (e.g. Singh Nagar, GGH, Nunna).',
      };
    }
    return { ok: true, order };
  };

  if (!onlineMode) {
    return fallbackOrder();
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
      return fallbackOrder();
    }

    if (res.ok) {
      const data = (await res.json()) as { text?: string };
      const match = data.text?.match(/\{[\s\S]*\}/);
      if (match) {
        const parsedJson = JSON.parse(match[0]) as unknown;
        const validated = validateGeminiIntakePayload(parsedJson, sites);
        if (validated) {
          const quantity = computeDemandQuantity(
            validated.item,
            validated.people,
            validated.urgent
          );
          return {
            ok: true,
            order: {
              siteId: validated.site.id,
              siteName: validated.site.name,
              item: validated.item,
              peopleCount: validated.people,
              quantity,
              urgent: validated.urgent,
              note: text.trim(),
              source: 'gemini',
            },
          };
        }
      }
    }
  } catch {
    // Reject invalid Gemini output and fall back to deterministic/cached parser
  }

  return fallbackOrder();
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

export type PhotoHazardResult =
  | {
      ok: true;
      flooded: boolean;
      confidence: number;
      severity: 'low' | 'moderate' | 'severe';
      summary: string;
      source: 'gemini';
    }
  | {
      ok: false;
      flooded: false;
      confidence: 0;
      summary: string;
      source: 'offline' | 'error';
    };

/** Analyzes an uploaded road photo for flooding via Gemini Vision when online; never fabricates offline floods. */
export async function analyzeFloodPhotoInput(params: {
  base64Data: string;
  mimeType: string;
  locationHint: string;
  onlineMode: boolean;
  onRateLimit: () => void;
}): Promise<PhotoHazardResult> {
  const { base64Data, mimeType, locationHint, onlineMode, onRateLimit } = params;
  if (!onlineMode) {
    return {
      ok: false,
      flooded: false,
      confidence: 0,
      summary: 'Photo check needs Online mode',
      source: 'offline',
    };
  }
  if (base64Data.length === 0) {
    return {
      ok: false,
      flooded: false,
      confidence: 0,
      summary: 'No photo data provided; no flood injected',
      source: 'error',
    };
  }

  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'photo_hazard',
        prompt: `Road condition photo near ${locationHint || 'relief corridor'}.`,
        media: { mimeType, data: base64Data },
      }),
    });
    if (res.status === 429) {
      onRateLimit();
      return {
        ok: false,
        flooded: false,
        confidence: 0,
        summary: 'Online limit reached; photo check unavailable',
        source: 'error',
      };
    }
    if (res.ok) {
      const data = (await res.json()) as { text?: string };
      const jsonMatch = (data.text ?? '').match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const obj = JSON.parse(jsonMatch[0]) as {
          flooded?: unknown;
          confidence?: unknown;
          severity?: unknown;
          summary?: unknown;
        };
        const sev =
          obj.severity === 'low' || obj.severity === 'moderate' || obj.severity === 'severe'
            ? obj.severity
            : 'moderate';
        const confidence =
          typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
            ? Math.max(0, Math.min(1, obj.confidence))
            : 0;
        if (typeof obj.flooded === 'boolean' && typeof obj.summary === 'string') {
          return {
            ok: true,
            flooded: obj.flooded,
            confidence,
            severity: sev,
            summary: obj.summary.replace(/\u2014/g, '-').slice(0, 180),
            source: 'gemini',
          };
        }
      }
    }
  } catch {
    // Error handled below without fabricating a flood
  }

  return {
    ok: false,
    flooded: false,
    confidence: 0,
    summary: 'Photo check failed; no flood injected',
    source: 'error',
  };
}

export type VoiceOrderResult =
  | { ok: true; transcript: string; parsed: GeminiParsedOrder }
  | { ok: false; message: string; transcript?: string };

/** Transcribes and parses a multilingual voice relief request via Gemini; never fabricates an order on failure. */
export async function parseVoiceOrderInput(params: {
  base64Data: string;
  mimeType: string;
  sites: ReliefSite[];
  onlineMode: boolean;
  onRateLimit: () => void;
}): Promise<VoiceOrderResult> {
  const { base64Data, mimeType, sites, onlineMode, onRateLimit } = params;
  if (!onlineMode) {
    return { ok: false, message: 'Voice needs Online mode' };
  }
  if (base64Data.length === 0) {
    return { ok: false, message: 'Recording empty; no order added' };
  }

  try {
    const res = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        task: 'voice_intake',
        prompt: 'Transcribe and translate this relief voice request (Telugu/Hindi/English).',
        context: { validSites: sites.map((s) => s.name) },
        media: { mimeType, data: base64Data },
      }),
    });
    if (res.status === 429) {
      onRateLimit();
      return { ok: false, message: 'Online limit reached; type your request instead' };
    }
    if (!res.ok) {
      return { ok: false, message: 'Voice transcription failed; type your request instead' };
    }
    const data = (await res.json()) as { text?: string };
    const jsonMatch = (data.text ?? '').match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        ok: false,
        message: 'Could not understand voice recording; type your request instead',
      };
    }
    const obj = JSON.parse(jsonMatch[0]) as {
      transcript?: unknown;
      site?: unknown;
      item?: unknown;
      people?: unknown;
      urgent?: unknown;
    };
    const transcript =
      typeof obj.transcript === 'string' && obj.transcript.trim().length > 0
        ? obj.transcript.trim().replace(/\u2014/g, '-')
        : '';
    const matchedSite = typeof obj.site === 'string' ? matchKnownSite(obj.site, sites) : null;
    const validItem =
      obj.item === 'Water' ||
      obj.item === 'Medkits' ||
      obj.item === 'Food' ||
      obj.item === 'Blankets'
        ? obj.item
        : null;
    const peopleCount =
      typeof obj.people === 'number' && Number.isFinite(obj.people) && obj.people > 0
        ? Math.round(obj.people)
        : null;

    if (!matchedSite) {
      return {
        ok: false,
        transcript: transcript || undefined,
        message: transcript
          ? `Could not match a site; transcript: '${transcript}'. Edit and add it as text?`
          : 'Could not match a site from voice recording. Edit and add it as text?',
      };
    }
    if (!validItem || peopleCount === null || typeof obj.urgent !== 'boolean') {
      return {
        ok: false,
        transcript: transcript || undefined,
        message: transcript
          ? `Incomplete voice request; transcript: '${transcript}'. Edit and add it as text?`
          : 'Could not extract item or people count from voice recording.',
      };
    }

    const finalTranscript =
      transcript || `${matchedSite.name}, ${peopleCount} people, ${validItem}`;
    return {
      ok: true,
      transcript: finalTranscript,
      parsed: {
        siteId: matchedSite.id,
        siteName: matchedSite.name,
        item: validItem,
        peopleCount,
        quantity: computeDemandQuantity(validItem, peopleCount, obj.urgent),
        urgent: obj.urgent,
        note: `Voice (${finalTranscript})`,
        source: 'gemini',
      },
    };
  } catch {
    return { ok: false, message: 'Voice transcription failed; type your request instead' };
  }
}
