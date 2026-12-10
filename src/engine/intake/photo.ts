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

function parsePhotoResponse(rawText: string): PhotoHazardResult | null {
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
  if (typeof obj.flooded !== 'boolean' || typeof obj.summary !== 'string') return null;
  const severity =
    obj.severity === 'low' || obj.severity === 'moderate' || obj.severity === 'severe'
      ? obj.severity
      : 'moderate';
  const confidence =
    typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
      ? Math.max(0, Math.min(1, obj.confidence))
      : 0;
  return {
    ok: true,
    flooded: obj.flooded,
    confidence,
    severity,
    summary: obj.summary.replace(/\u2014/g, '-').slice(0, 180),
    source: 'gemini',
  };
}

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
      const parsed = parsePhotoResponse(data.text ?? '');
      if (parsed) return parsed;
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
