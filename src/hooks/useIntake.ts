import { useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { SAVED_FLOOD_SHAPES } from '../data/floodShapes';
import {
  analyzeFloodPhotoInput,
  parseReliefNeedInput,
  parseVoiceOrderInput,
  type PhotoHazardResult,
} from '../engine/geminiClient';
import { addAdHocOrder } from '../engine/simulator';
import type {
  ActiveFlood,
  GeminiCacheSnapshot,
  ScenarioPack,
  SimulationState,
} from '../types/domain';

interface UseIntakeParams {
  simState: SimulationState;
  setSimState: Dispatch<SetStateAction<SimulationState>>;
  onlineMode: boolean;
  rateLimited: boolean;
  setRateLimited: (v: boolean) => void;
  activeScenarioRef: MutableRefObject<ScenarioPack | null>;
  geminiCacheRef: MutableRefObject<GeminiCacheSnapshot | null>;
  triggerFloodWithOptionalOnlineRouting: (flood: ActiveFlood) => Promise<void>;
}

function formatPhotoNotice(analysis: PhotoHazardResult): string {
  if (!analysis.ok) return analysis.summary;
  if (analysis.flooded && analysis.confidence >= 0.7) {
    return `Photo-to-Reroute (${analysis.source}, conf ${analysis.confidence.toFixed(2)}): ${analysis.summary}`;
  }
  if (analysis.flooded) {
    return `Photo check (${analysis.source}): ${analysis.summary} (confidence ${analysis.confidence.toFixed(2)} < 0.70, no flood injected)`;
  }
  return `Photo check (${analysis.source}): No flooding detected. ${analysis.summary}`;
}

/** Manages text, voice, and photo field intake without fabricating results on failure. */
export function useIntake({
  simState,
  setSimState,
  onlineMode,
  rateLimited,
  setRateLimited,
  activeScenarioRef,
  geminiCacheRef,
  triggerFloodWithOptionalOnlineRouting,
}: UseIntakeParams) {
  const [lastIntakeNotice, setLastIntakeNotice] = useState<string | null>(null);
  const canUseOnline = onlineMode && !rateLimited;

  const handleSubmitNeed = async (text: string): Promise<boolean> => {
    const result = await parseReliefNeedInput({
      text,
      sites: simState.sites,
      onlineMode: canUseOnline,
      geminiCache: geminiCacheRef.current,
      onRateLimit: () => setRateLimited(true),
    });
    if (!result.ok) {
      setLastIntakeNotice(result.message);
      return false;
    }
    setSimState((prev) => addAdHocOrder(prev, result.order));
    setLastIntakeNotice(
      `Added order (${result.order.source}): ${result.order.siteName}, ${result.order.quantity} ${result.order.item} (${result.order.peopleCount} people${result.order.urgent ? ', urgent' : ''})`
    );
    return true;
  };

  const handleSubmitVoiceAudio = async (
    base64Data: string,
    mimeType: string
  ): Promise<{ ok: boolean; transcript?: string }> => {
    const result = await parseVoiceOrderInput({
      base64Data,
      mimeType,
      sites: simState.sites,
      onlineMode: canUseOnline,
      onRateLimit: () => setRateLimited(true),
    });
    if (!result.ok) {
      setLastIntakeNotice(result.message);
      return { ok: false, transcript: result.transcript };
    }
    setSimState((prev) => addAdHocOrder(prev, result.parsed));
    setLastIntakeNotice(
      `Voice order (${result.parsed.source}): "${result.transcript}" -> ${result.parsed.siteName}, ${result.parsed.quantity} ${result.parsed.item}`
    );
    return { ok: true, transcript: result.transcript };
  };

  const handleSubmitFloodPhoto = async (base64Data: string, mimeType: string, fileName: string) => {
    const targetShape = (activeScenarioRef.current?.floodShapes ?? SAVED_FLOOD_SHAPES)[0];
    const analysis = await analyzeFloodPhotoInput({
      base64Data,
      mimeType,
      locationHint: targetShape?.name ?? fileName,
      onlineMode: canUseOnline,
      onRateLimit: () => setRateLimited(true),
    });
    if (analysis.ok && analysis.flooded && analysis.confidence >= 0.7 && targetShape) {
      await triggerFloodWithOptionalOnlineRouting({
        id: `fl_photo_${Date.now()}`,
        name: `Photo: ${targetShape.name}`,
        source: 'saved',
        shapeId: targetShape.id,
        polygon: targetShape.polygon,
        createdAtSimSec: simState.simTimeSec,
      });
    }
    setLastIntakeNotice(formatPhotoNotice(analysis));
  };

  return {
    lastIntakeNotice,
    setLastIntakeNotice,
    handleSubmitNeed,
    handleSubmitVoiceAudio,
    handleSubmitFloodPhoto,
  };
}
