import type { ProviderId } from "../domain/types";
import { ProviderError } from "./api-errors";

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  canTranscribe: boolean;
  canNotes: boolean;
  defaultTranscriptionModel: string;
  defaultNotesModel: string;
  transcriptionModelSuggestions: string[];
  notesModelSuggestions: string[];
  keySignupUrl: string;
  host: string;
  baseUrl: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  gemini: {
    id: "gemini",
    label: "Gemini",
    canTranscribe: true,
    canNotes: true,
    defaultTranscriptionModel: "gemini-3.5-flash-lite",
    defaultNotesModel: "gemini-3.5-flash-lite",
    transcriptionModelSuggestions: ["gemini-3.5-flash-lite"],
    notesModelSuggestions: ["gemini-3.5-flash-lite"],
    keySignupUrl: "https://aistudio.google.com/apikey",
    host: "generativelanguage.googleapis.com",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    canTranscribe: true,
    canNotes: true,
    defaultTranscriptionModel: "whisper-1",
    defaultNotesModel: "gpt-4o-mini",
    transcriptionModelSuggestions: [
      "whisper-1",
      "gpt-4o-transcribe",
      "gpt-4o-mini-transcribe",
    ],
    notesModelSuggestions: ["gpt-4o-mini", "gpt-4o"],
    keySignupUrl: "https://platform.openai.com/api-keys",
    host: "api.openai.com",
    baseUrl: "https://api.openai.com/v1",
  },
  groq: {
    id: "groq",
    label: "Groq",
    canTranscribe: true,
    canNotes: true,
    defaultTranscriptionModel: "whisper-large-v3-turbo",
    defaultNotesModel: "llama-3.3-70b-versatile",
    transcriptionModelSuggestions: [
      "whisper-large-v3-turbo",
      "whisper-large-v3",
      "distil-whisper-large-v3-en",
    ],
    notesModelSuggestions: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
    keySignupUrl: "https://console.groq.com/keys",
    host: "api.groq.com",
    baseUrl: "https://api.groq.com/openai/v1",
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic",
    canTranscribe: false,
    canNotes: true,
    defaultTranscriptionModel: "",
    defaultNotesModel: "claude-sonnet-4-5",
    transcriptionModelSuggestions: [],
    notesModelSuggestions: [
      "claude-sonnet-4-5",
      "claude-haiku-4-5",
      "claude-opus-4-5",
    ],
    keySignupUrl: "https://console.anthropic.com/settings/keys",
    host: "api.anthropic.com",
    baseUrl: "https://api.anthropic.com/v1",
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    canTranscribe: false,
    canNotes: true,
    defaultTranscriptionModel: "",
    defaultNotesModel: "openai/gpt-4o-mini",
    transcriptionModelSuggestions: [],
    notesModelSuggestions: [
      "openai/gpt-4o-mini",
      "anthropic/claude-sonnet-4.5",
      "google/gemini-2.5-flash",
    ],
    keySignupUrl: "https://openrouter.ai/keys",
    host: "openrouter.ai",
    baseUrl: "https://openrouter.ai/api/v1",
  },
  custom: {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    canTranscribe: true,
    canNotes: true,
    defaultTranscriptionModel: "",
    defaultNotesModel: "",
    transcriptionModelSuggestions: [],
    notesModelSuggestions: [],
    keySignupUrl: "",
    host: "",
    baseUrl: "",
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];
export const TRANSCRIPTION_PROVIDERS = PROVIDER_IDS.filter(
  (id) => PROVIDERS[id].canTranscribe,
);
export const NOTES_PROVIDERS = PROVIDER_IDS.filter(
  (id) => PROVIDERS[id].canNotes,
);

export function providerInfo(id: ProviderId): ProviderInfo {
  return PROVIDERS[id] ?? PROVIDERS.gemini;
}

export function assertCanTranscribe(id: ProviderId) {
  if (!providerInfo(id).canTranscribe)
    throw new ProviderError(
      false,
      `${providerInfo(id).label} cannot transcribe audio in NoteRelay. Choose Gemini, OpenAI, Groq, or a custom OpenAI-compatible endpoint for transcription in Settings.`,
    );
}

/** Validate and normalize a user-supplied OpenAI-compatible base URL. */
export function normalizeCustomBaseUrl(raw: string): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed)
    throw new ProviderError(
      false,
      "Enter the custom provider base URL in Settings (for example https://example.com/v1).",
    );
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ProviderError(
      false,
      "The custom provider base URL is not a valid URL. Use a full https:// address, for example https://example.com/v1.",
    );
  }
  if (url.protocol !== "https:")
    throw new ProviderError(
      false,
      "The custom provider base URL must start with https:// so your API key and lecture data are encrypted in transit.",
    );
  if (url.username || url.password)
    throw new ProviderError(
      false,
      "Remove credentials from the custom provider base URL and use the API key field instead.",
    );
  return trimmed;
}

export function requireModel(label: string, model: string): string {
  const value = (model ?? "").trim();
  if (!value)
    throw new ProviderError(
      false,
      `Enter a ${label} model ID in Settings before processing.`,
    );
  if (!/^[\w./:-]{1,200}$/.test(value))
    throw new ProviderError(false, `Enter a valid ${label} model ID.`);
  return value;
}

export function requireKey(label: string, key: string) {
  if (!key?.trim())
    throw new ProviderError(
      false,
      `Add your ${label} API key in Settings before processing.`,
    );
}
