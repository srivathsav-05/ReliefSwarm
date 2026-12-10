import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateGeminiBody } from '../../../lib/proxy/handlers';
import { INITIAL_SITES } from '../../data/vijayawada';
import {
  analyzeFloodPhotoInput,
  parseOrderDeterministic,
  parseReliefNeedInput,
  parseVoiceOrderInput,
} from '../geminiClient';

describe('Phase 5 & 6 Multimodal Honesty & Validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('validates photo_hazard and voice_intake media payloads in Gemini proxy', () => {
    const okPhoto = validateGeminiBody({
      task: 'photo_hazard',
      prompt: 'Check road flooding',
      media: { mimeType: 'image/jpeg', data: 'QUJDREVGR0g=' },
    });
    expect(okPhoto.ok).toBe(true);

    const okVoice = validateGeminiBody({
      task: 'voice_intake',
      prompt: 'Transcribe Telugu audio',
      media: { mimeType: 'audio/webm;codecs=opus', data: 'QUJDREVGR0g=' },
    });
    expect(okVoice.ok).toBe(true);

    const badMime = validateGeminiBody({
      task: 'photo_hazard',
      prompt: 'Check',
      media: { mimeType: 'application/pdf', data: 'QUJDREVGR0g=' },
    });
    expect(badMime.ok).toBe(false);
  });

  it('never fabricates a flood or order offline, and rejects unknown sites', async () => {
    const photoRes = await analyzeFloodPhotoInput({
      base64Data: 'QUJDREVGR0g=',
      mimeType: 'image/jpeg',
      locationHint: 'Singh Nagar Culvert',
      onlineMode: false,
      onRateLimit: () => undefined,
    });
    expect(photoRes.ok).toBe(false);
    expect(photoRes.flooded).toBe(false);
    expect(photoRes.summary).toContain('Online mode');

    const voiceRes = await parseVoiceOrderInput({
      base64Data: 'QUJDREVGR0g=',
      mimeType: 'audio/webm',
      sites: INITIAL_SITES,
      onlineMode: false,
      onRateLimit: () => undefined,
    });
    expect(voiceRes.ok).toBe(false);
    if (!voiceRes.ok) {
      expect(voiceRes.message).toContain('Online mode');
    }

    expect(parseOrderDeterministic('300 people need water', INITIAL_SITES)).toBeNull();
    const textRes = await parseReliefNeedInput({
      text: 'Unknown village XYZ, 300 people, water',
      sites: INITIAL_SITES,
      onlineMode: false,
      geminiCache: null,
      onRateLimit: () => undefined,
    });
    expect(textRes.ok).toBe(false);
    if (!textRes.ok) {
      expect(textRes.message).toContain('Could not match a known relief site');
    }
  });

  it('returns transcript without creating an order when voice site does not match, and gates photo flood on confidence >= 0.7', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            text: JSON.stringify({
              transcript: '200 people need water at Amalapuram',
              site: 'Amalapuram',
              item: 'Water',
              people: 200,
              urgent: true,
            }),
          }),
          { status: 200 }
        )
      )
    );

    const voiceUnmatched = await parseVoiceOrderInput({
      base64Data: 'QUJDREVGR0g=',
      mimeType: 'audio/webm',
      sites: INITIAL_SITES,
      onlineMode: true,
      onRateLimit: () => undefined,
    });
    expect(voiceUnmatched.ok).toBe(false);
    if (!voiceUnmatched.ok) {
      expect(voiceUnmatched.transcript).toBe('200 people need water at Amalapuram');
      expect(voiceUnmatched.message).toContain('Could not match a site');
    }

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            text: JSON.stringify({
              flooded: true,
              confidence: 0.55,
              severity: 'moderate',
              summary: 'Puddle visible on road shoulder.',
            }),
          }),
          { status: 200 }
        )
      )
    );

    const lowConfPhoto = await analyzeFloodPhotoInput({
      base64Data: 'QUJDREVGR0g=',
      mimeType: 'image/jpeg',
      locationHint: 'Singh Nagar',
      onlineMode: true,
      onRateLimit: () => undefined,
    });
    expect(lowConfPhoto.ok).toBe(true);
    expect(lowConfPhoto.flooded).toBe(true);
    expect(lowConfPhoto.confidence).toBeLessThan(0.7);
  });
});
