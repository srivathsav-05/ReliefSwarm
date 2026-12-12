import type { GeminiParsedOrder, ReliefSite, SupplyItem } from '../../types/domain';
import { matchKnownSite, parseReliefNeedInput } from './text';
import { extractContainerSpec, resolveContainerDemand } from './units';

export type VoiceOrderResult =
  | { ok: true; transcript: string; parsed: GeminiParsedOrder }
  | { ok: false; message: string; transcript?: string };

const VALID_ITEMS = new Set<SupplyItem>(['Water', 'Medkits', 'Food', 'Blankets']);

function extractVoiceTranscript(obj: Record<string, unknown>): string {
  return typeof obj.transcript === 'string' && obj.transcript.trim().length > 0
    ? obj.transcript.trim().replace(/\u2014/g, '-')
    : '';
}

function buildValidatedVoiceOrder(params: {
  matchedSite: ReliefSite;
  validItem: SupplyItem;
  peopleCount: number;
  urgent: boolean;
  transcript: string;
}): VoiceOrderResult {
  const { matchedSite, validItem, peopleCount, urgent, transcript } = params;
  const finalTranscript = transcript || `${matchedSite.name}, ${peopleCount} people, ${validItem}`;
  const resolved = resolveContainerDemand({
    containerSpec: extractContainerSpec(finalTranscript),
    item: validItem,
    peopleCount,
    urgent,
  });
  if (!resolved.ok) {
    return {
      ok: false,
      transcript: finalTranscript,
      message: resolved.message,
    };
  }
  return {
    ok: true,
    transcript: finalTranscript,
    parsed: {
      siteId: matchedSite.id,
      siteName: matchedSite.name,
      item: validItem,
      peopleCount,
      quantity: resolved.quantity,
      urgent,
      note: resolved.unitNote
        ? `Voice (${finalTranscript}) | ${resolved.unitNote}`
        : `Voice (${finalTranscript})`,
      unitNote: resolved.unitNote ?? undefined,
      source: 'gemini',
    },
  };
}

function validateVoiceJson(obj: Record<string, unknown>, sites: ReliefSite[]): VoiceOrderResult {
  const transcript = extractVoiceTranscript(obj);
  const matchedSite = typeof obj.site === 'string' ? matchKnownSite(obj.site, sites) : null;
  if (!matchedSite) {
    return {
      ok: false,
      transcript: transcript || undefined,
      message: transcript
        ? `Could not match a site; transcript: '${transcript}'. Edit and add it as text?`
        : 'Could not match a site from voice recording. Edit and add it as text?',
    };
  }
  const validItem = VALID_ITEMS.has(obj.item as SupplyItem) ? (obj.item as SupplyItem) : null;
  const peopleCount =
    typeof obj.people === 'number' && Number.isFinite(obj.people) && obj.people > 0
      ? Math.round(obj.people)
      : null;
  if (!validItem || peopleCount === null || typeof obj.urgent !== 'boolean') {
    return {
      ok: false,
      transcript: transcript || undefined,
      message: transcript
        ? `Incomplete voice request; transcript: '${transcript}'. Edit and add it as text?`
        : 'Could not extract item or people count from voice recording.',
    };
  }

  return buildValidatedVoiceOrder({
    matchedSite,
    validItem,
    peopleCount,
    urgent: obj.urgent,
    transcript,
  });
}

async function tryFallbackTranscript(params: {
  transcript: string;
  sites: ReliefSite[];
  onlineMode: boolean;
  onRateLimit: () => void;
}): Promise<VoiceOrderResult | null> {
  const clean = params.transcript.trim();
  if (!clean) return null;
  const parsed = await parseReliefNeedInput({
    text: clean,
    sites: params.sites,
    onlineMode: params.onlineMode,
    onRateLimit: params.onRateLimit,
    geminiCache: null,
  });
  if (parsed.ok) {
    return {
      ok: true,
      transcript: clean,
      parsed: { ...parsed.order, note: `Voice (${clean})` },
    };
  }
  return { ok: false, transcript: clean, message: parsed.message };
}

/** Transcribes and parses a multilingual voice relief request via Gemini; never fabricates an order on failure. */
export async function parseVoiceOrderInput(params: {
  base64Data: string;
  mimeType: string;
  sites: ReliefSite[];
  onlineMode: boolean;
  onRateLimit: () => void;
  fallbackTranscript?: string;
}): Promise<VoiceOrderResult> {
  const { base64Data, mimeType, sites, onlineMode, onRateLimit, fallbackTranscript = '' } = params;
  if (!onlineMode) return { ok: false, message: 'Voice needs Online mode' };
  if (base64Data.length === 0) return { ok: false, message: 'Recording empty; no order added' };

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
      const fb = await tryFallbackTranscript({
        transcript: fallbackTranscript,
        sites,
        onlineMode,
        onRateLimit,
      });
      return fb ?? { ok: false, message: 'Voice transcription failed; type your request instead' };
    }
    const data = (await res.json()) as { text?: string };
    const jsonMatch = (data.text ?? '').match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      const fb = await tryFallbackTranscript({
        transcript: fallbackTranscript,
        sites,
        onlineMode,
        onRateLimit,
      });
      return (
        fb ?? {
          ok: false,
          message: 'Could not understand voice recording; type your request instead',
        }
      );
    }
    return validateVoiceJson(JSON.parse(jsonMatch[0]) as Record<string, unknown>, sites);
  } catch {
    const fb = await tryFallbackTranscript({
      transcript: fallbackTranscript,
      sites,
      onlineMode,
      onRateLimit,
    });
    return fb ?? { ok: false, message: 'Voice transcription failed; type your request instead' };
  }
}
