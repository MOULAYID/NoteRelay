import type { ProviderId, Settings } from "../domain/types";
import { ProviderError } from "./api-errors";
import { anthropic, anthropicPing } from "./anthropic";
import {
  gemini,
  testAudioConnection,
  testConnection as geminiTestConnection,
} from "./gemini";
import { chatPing, modelsPing, openAICompatible } from "./openai-compatible";
import { assertCanTranscribe, providerInfo } from "./registry";
import type { StudyProvider, TranscriptionProvider } from "./shared";

export { ProviderError } from "./api-errors";
export type {
  ProviderResult,
  StudyProvider,
  TranscriptionProvider,
} from "./shared";

export function transcriptionProvider(
  id: ProviderId,
  settings: Pick<Settings, "customBaseUrl">,
): TranscriptionProvider {
  assertCanTranscribe(id);
  if (id === "gemini") return gemini;
  return openAICompatible(id, settings.customBaseUrl);
}

export function notesProvider(
  id: ProviderId,
  settings: Pick<Settings, "customBaseUrl">,
): StudyProvider {
  if (id === "gemini") return gemini;
  if (id === "anthropic") return anthropic;
  return openAICompatible(id, settings.customBaseUrl);
}

/**
 * Verify a provider key without sending a lecture.
 * Notes purpose: a small JSON chat ping. Transcription purpose: Gemini sends
 * 0.25s of synthetic silence; OpenAI-compatible providers list models.
 */
export async function testConnection(
  id: ProviderId,
  key: string,
  model: string,
  settings: Pick<Settings, "customBaseUrl">,
  purpose: "notes" | "transcription",
): Promise<void> {
  if (purpose === "transcription") {
    assertCanTranscribe(id);
    if (id === "gemini") return testAudioConnection(key, model);
    return modelsPing(id, key, settings.customBaseUrl);
  }
  if (!providerInfo(id).canNotes)
    throw new ProviderError(
      false,
      `${providerInfo(id).label} cannot generate notes in NoteRelay.`,
    );
  if (id === "gemini") return geminiTestConnection(key, model);
  if (id === "anthropic") return anthropicPing(key, model);
  return chatPing(id, key, model, settings.customBaseUrl);
}
