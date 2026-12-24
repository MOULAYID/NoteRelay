import { z } from "zod";
import { networkError, providerHttpError, ProviderError } from "./api-errors";
import { requireKey, requireModel } from "./registry";
import {
  NOTES_SYSTEM,
  buildNotesPrompt,
  parseNotes,
  type StudyProvider,
} from "./shared";

const LABEL = "Anthropic";
const API = "https://api.anthropic.com/v1";

const MessageResponse = z.object({
  content: z.array(
    z.object({
      type: z.string(),
      text: z.string().optional(),
    }),
  ),
  stop_reason: z.string().nullable().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
    })
    .optional(),
});

async function postMessage(key: string, body: unknown): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${API}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        // Required by Anthropic for direct browser/extension calls with a user key.
        "anthropic-dangerous-direct-browser-access": "true",
      },
      signal: AbortSignal.timeout(70000),
      body: JSON.stringify(body),
    });
  } catch {
    throw networkError(LABEL);
  }
  if (!response.ok) throw await providerHttpError(LABEL, response);
  try {
    return await response.json();
  } catch {
    throw new ProviderError(
      false,
      "Anthropic returned invalid JSON. No existing result was overwritten.",
    );
  }
}

function textOf(data: unknown): {
  text: string;
  input: number;
  output: number;
} {
  const parsed = MessageResponse.safeParse(data);
  if (!parsed.success)
    throw new ProviderError(false, "Study notes failed validation.");
  if (parsed.data.stop_reason === "max_tokens")
    throw new ProviderError(
      false,
      "Anthropic returned an incomplete response. Try a smaller request or another model.",
    );
  return {
    text: parsed.data.content
      .filter((b) => b.type === "text")
      .map((b) => b.text ?? "")
      .join(""),
    input: parsed.data.usage?.input_tokens ?? 0,
    output: parsed.data.usage?.output_tokens ?? 0,
  };
}

export const anthropic: StudyProvider = {
  async generate(
    key,
    model,
    transcript,
    format,
    language,
    length,
    vocabulary = "",
  ) {
    requireKey(LABEL, key);
    const selectedModel = requireModel(LABEL, model);
    const data = await postMessage(key, {
      model: selectedModel,
      max_tokens: 8192,
      system: `${NOTES_SYSTEM} Respond with only the JSON object, no markdown fences or commentary.`,
      messages: [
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
    });
    const { text, input, output } = textOf(data);
    return {
      value: parseNotes(text, transcript, LABEL),
      inputTokens: input,
      outputTokens: output,
    };
  },
};

export async function anthropicPing(key: string, model: string) {
  requireKey(LABEL, key);
  const selectedModel = requireModel(LABEL, model);
  const data = await postMessage(key, {
    model: selectedModel,
    max_tokens: 32,
    system: "Connection test. Return only the requested JSON.",
    messages: [{ role: "user", content: 'Return {"ok":true}.' }],
  });
  textOf(data);
}
