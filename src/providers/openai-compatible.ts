import { z } from "zod";
import { networkError, providerHttpError, ProviderError } from "./api-errors";
import {
  normalizeCustomBaseUrl,
  providerInfo,
  requireKey,
  requireModel,
} from "./registry";
import {
  NOTES_SYSTEM,
  buildNotesPrompt,
  mapSegments,
  parseNotes,
  type ProviderResult,
  type StudyProvider,
  type TranscriptionProvider,
} from "./shared";
import type { ProviderId } from "../domain/types";

const ChatResponse = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
    })
    .optional(),
});

const TranscriptionResponse = z.object({
  text: z.string().optional(),
  segments: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        text: z.string(),
      }),
    )
    .optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .optional(),
});

const LANGUAGE_CODES: Record<string, string> = {
  English: "en",
  French: "fr",
  en: "en",
  fr: "fr",
};

export function baseUrlFor(id: ProviderId, customBaseUrl = ""): string {
  if (id === "custom") return normalizeCustomBaseUrl(customBaseUrl);
  return providerInfo(id).baseUrl;
}

async function postJson(
  label: string,
  url: string,
  key: string,
  body: unknown,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      signal: AbortSignal.timeout(70000),
      body: JSON.stringify(body),
    });
  } catch {
    throw networkError(label);
  }
  if (!response.ok) throw await providerHttpError(label, response);
  try {
    return await response.json();
  } catch {
    throw new ProviderError(
      false,
      `${label} returned invalid JSON. No existing result was overwritten.`,
    );
  }
}

export function openAICompatible(
  id: ProviderId,
  customBaseUrl = "",
): TranscriptionProvider & StudyProvider {
  const label = providerInfo(id).label;
  const base = () => baseUrlFor(id, customBaseUrl);
  return {
    async transcribe(
      key,
      model,
      audio,
      duration,
      language,
      offset,
      vocabulary = "",
    ) {
      requireKey(label, key);
      const selectedModel = requireModel(label, model);
      const form = new FormData();
      form.append(
        "file",
        new File([audio], "lecture.wav", { type: "audio/wav" }),
      );
      form.append("model", selectedModel);
      form.append("response_format", "verbose_json");
      form.append("timestamp_granularities[]", "segment");
      const code = LANGUAGE_CODES[language];
      if (code) form.append("language", code);
      if (vocabulary.trim())
        form.append("prompt", vocabulary.trim().slice(0, 1000));
      let response: Response;
      try {
        response = await fetch(`${base()}/audio/transcriptions`, {
          method: "POST",
          headers: { Authorization: `Bearer ${key}` },
          signal: AbortSignal.timeout(120000),
          body: form,
        });
      } catch {
        throw networkError(label);
      }
      if (!response.ok) throw await providerHttpError(label, response);
      let data: unknown;
      try {
        data = await response.json();
      } catch {
        throw new ProviderError(
          false,
          `${label} returned invalid JSON. No existing result was overwritten.`,
        );
      }
      const parsed = TranscriptionResponse.safeParse(data);
      if (!parsed.success)
        throw new ProviderError(
          false,
          "Transcript response failed validation.",
        );
      const raw = parsed.data.segments?.length
        ? parsed.data.segments
        : parsed.data.text?.trim()
          ? [{ start: 0, end: duration, text: parsed.data.text }]
          : [];
      return {
        value: mapSegments(raw, duration, offset),
        inputTokens: parsed.data.usage?.input_tokens ?? 0,
        outputTokens: parsed.data.usage?.output_tokens ?? 0,
      } satisfies ProviderResult<ReturnType<typeof mapSegments>>;
    },
    async generate(
      key,
      model,
      transcript,
      format,
      language,
      length,
      vocabulary = "",
    ) {
      requireKey(label, key);
      const selectedModel = requireModel(label, model);
      const data = await postJson(label, `${base()}/chat/completions`, key, {
        model: selectedModel,
        messages: [
          { role: "system", content: NOTES_SYSTEM },
          {
            role: "user",
            content: buildNotesPrompt(
              transcript,
              format,
              language,
              length,
              vocabulary,
            ),
          },
        ],
        response_format: { type: "json_object" },
      });
      const parsed = ChatResponse.safeParse(data);
      if (!parsed.success)
        throw new ProviderError(false, "Study notes failed validation.");
      const choice = parsed.data.choices[0];
      if (choice.finish_reason === "length")
        throw new ProviderError(
          false,
          `${label} returned an incomplete response. Try a smaller request or another model.`,
        );
      const content = choice.message.content ?? "";
      return {
        value: parseNotes(content, transcript, label),
        inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
        outputTokens: parsed.data.usage?.completion_tokens ?? 0,
      };
    },
  };
}

/** Small chat ping used to verify a notes key/model without sending a lecture. */
export async function chatPing(
  id: ProviderId,
  key: string,
  model: string,
  customBaseUrl = "",
) {
  const label = providerInfo(id).label;
  requireKey(label, key);
  const selectedModel = requireModel(label, model);
  const data = await postJson(
    label,
    `${baseUrlFor(id, customBaseUrl)}/chat/completions`,
    key,
    {
      model: selectedModel,
      messages: [
        {
          role: "system",
          content: "Connection test. Return only the requested JSON.",
        },
        { role: "user", content: 'Return {"ok":true}.' },
      ],
      response_format: { type: "json_object" },
      max_tokens: 32,
    },
  );
  if (!ChatResponse.safeParse(data).success)
    throw new ProviderError(false, `${label} returned an unexpected response.`);
}

/** Models-list check used to verify a transcription key/base URL. */
export async function modelsPing(
  id: ProviderId,
  key: string,
  customBaseUrl = "",
) {
  const label = providerInfo(id).label;
  requireKey(label, key);
  let response: Response;
  try {
    response = await fetch(`${baseUrlFor(id, customBaseUrl)}/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    throw networkError(label);
  }
  if (!response.ok) throw await providerHttpError(label, response);
}
