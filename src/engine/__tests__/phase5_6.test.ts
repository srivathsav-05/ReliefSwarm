import { describe, expect, it } from 'vitest';
import { validateGeminiBody } from '../../../lib/proxy/handlers';
import { INITIAL_SITES } from '../../data/vijayawada';
import { analyzeFloodPhotoInput, parseVoiceOrderInput } from '../geminiClient';

describe('Phase 5 & 6 Multimodal Proxy & Client Fallback', () => {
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

  it('provides offline fallback for Photo-to-Reroute and Record Voice intake', async () => {
    const photoRes = await analyzeFloodPhotoInput({
      base64Data: '',
      mimeType: 'image/jpeg',
      locationHint: 'Singh Nagar Culvert',
      onlineMode: false,
      onRateLimit: () => undefined,
    });
    expect(photoRes.flooded).toBe(true);
    expect(photoRes.source).toBe('cached_fallback');

    const voiceRes = await parseVoiceOrderInput({
      base64Data: '',
      mimeType: 'audio/webm',
      sites: INITIAL_SITES,
      onlineMode: false,
      onRateLimit: () => undefined,
    });
    expect(voiceRes.parsed.siteId).toBe('site_singhnagar');
    expect(voiceRes.parsed.item).toBe('Water');
    expect(voiceRes.parsed.quantity).toBe(68);
  });
});
