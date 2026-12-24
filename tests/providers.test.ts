import { afterEach, expect, it, vi } from "vitest";
import { anthropic } from "../src/providers/anthropic";
import { openAICompatible } from "../src/providers/openai-compatible";
import {
  NOTES_PROVIDERS,
  PROVIDERS,
  TRANSCRIPTION_PROVIDERS,
  assertCanTranscribe,
  normalizeCustomBaseUrl,
} from "../src/providers/registry";
import { migrateKeys } from "../src/storage/settings";
import type { Transcript } from "../src/domain/types";

afterEach(() => vi.unstubAllGlobals());

const transcript: Transcript = {
  id: "t",
  sessionId: "s",
  createdAt: 1,
  model: "test",
  language: "en",
  segments: [
    {
      id: "seg-1",
      start: 0,
      end: 2,
      text: "A neuron computes a sum.",
      approximate: true,
    },
  ],
  status: "complete",
  revision: 1,
};

const notes = {
  title: "Neuron",
  sections: [
    {
      heading: "Weighted sum",
      content: "A neuron computes a sum.",
      sourceIds: ["seg-1"],
      kind: "lecture",
    },
  ],
  warnings: [],
};

it("registry capability rules keep Anthropic/OpenRouter notes-only", () => {
  expect(TRANSCRIPTION_PROVIDERS).toEqual([
    "gemini",
    "openai",
    "groq",
    "custom",
  ]);
  expect(NOTES_PROVIDERS).toEqual([
    "gemini",
    "openai",
    "groq",
    "anthropic",
    "openrouter",
    "custom",
  ]);
  expect(PROVIDERS.openai.defaultTranscriptionModel).toBe("whisper-1");
  expect(PROVIDERS.groq.defaultNotesModel).toBe("llama-3.3-70b-versatile");
  expect(() => assertCanTranscribe("anthropic")).toThrow("cannot transcribe");
  expect(() => assertCanTranscribe("openrouter")).toThrow("cannot transcribe");
  expect(() => assertCanTranscribe("groq")).not.toThrow();
});

it("validates and normalizes custom base URLs", () => {
  expect(normalizeCustomBaseUrl(" https://example.com/v1/// ")).toBe(
    "https://example.com/v1",
  );
  expect(() => normalizeCustomBaseUrl("")).toThrow("base URL");
  expect(() => normalizeCustomBaseUrl("http://example.com/v1")).toThrow(
    "https",
  );
  expect(() => normalizeCustomBaseUrl("not a url")).toThrow("valid URL");
  expect(() =>
    normalizeCustomBaseUrl("https://user:pass@example.com/v1"),
  ).toThrow("credentials");
});

it("migrates a legacy Gemini key into the per-provider record", () => {
  expect(migrateKeys("legacy", undefined)).toEqual({ gemini: "legacy" });
  expect(migrateKeys("legacy", { openai: "o" })).toEqual({
    gemini: "legacy",
    openai: "o",
  });
  expect(migrateKeys("legacy", { gemini: "newer" })).toEqual({
    gemini: "newer",
  });
  expect(migrateKeys(undefined, { groq: "" })).toEqual({});
});

it("openai-compatible notes parse with usage and cited sections", async () => {
  const mock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        choices: [
          {
            message: { content: JSON.stringify(notes) },
            finish_reason: "stop",
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 12 },
      }),
      { status: 200 },
    ),
  );
  vi.stubGlobal("fetch", mock);
  const result = await openAICompatible("openrouter").generate(
    "test-key",
    "openai/gpt-4o-mini",
    transcript,
    "summary",
    "English",
    "short",
  );
  expect(result.value.title).toBe("Neuron");
  expect(result.inputTokens).toBe(40);
  expect(result.outputTokens).toBe(12);
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
  expect(init.headers.Authorization).toBe("Bearer test-key");
  const body = JSON.parse(init.body);
  expect(body.response_format).toEqual({ type: "json_object" });
  expect(body.messages[1].content).toContain("seg-1");
});

it("openai-compatible transcription maps verbose_json segments with offset", async () => {
  const mock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        text: "Bonjour le monde. Deuxième phrase.",
        segments: [
          { start: 0, end: 1.5, text: " Bonjour le monde. " },
          { start: 1.5, end: 3, text: "Deuxième phrase." },
        ],
      }),
      { status: 200 },
    ),
  );
  vi.stubGlobal("fetch", mock);
  const result = await openAICompatible("groq").transcribe(
    "test-key",
    "whisper-large-v3-turbo",
    new Blob(["wav"], { type: "audio/wav" }),
    3,
    "French",
    30,
    "récupération active",
  );
  expect(result.value).toHaveLength(2);
  expect(result.value[0]).toMatchObject({
    start: 30,
    end: 31.5,
    text: "Bonjour le monde.",
  });
  expect(result.value[1].start).toBe(31.5);
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
  const form = init.body as FormData;
  expect(form.get("model")).toBe("whisper-large-v3-turbo");
  expect(form.get("response_format")).toBe("verbose_json");
  expect(form.get("timestamp_granularities[]")).toBe("segment");
  expect(form.get("language")).toBe("fr");
  expect(form.get("prompt")).toBe("récupération active");
  expect((form.get("file") as File).name).toBe("lecture.wav");
});

it("openai-compatible errors name the provider and stay retryable on 429", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("private-body", { status: 429 })),
  );
  const error = await openAICompatible("openai")
    .generate(
      "test-key",
      "gpt-4o-mini",
      transcript,
      "summary",
      "English",
      "short",
    )
    .catch((e) => e);
  expect(error.retryable).toBe(true);
  expect(error.message).toContain("OpenAI HTTP 429");
  expect(error.message).not.toContain("private-body");
});

it("custom provider requires https base URL and a model", async () => {
  await expect(
    openAICompatible("custom", "http://localhost:11434/v1").generate(
      "k",
      "m",
      transcript,
      "summary",
      "English",
      "short",
    ),
  ).rejects.toThrow("https");
  await expect(
    openAICompatible("custom", "https://example.com/v1").generate(
      "k",
      "",
      transcript,
      "summary",
      "English",
      "short",
    ),
  ).rejects.toThrow("model ID");
});

it("anthropic notes parse text blocks, strip code fences, map usage", async () => {
  const mock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        content: [
          { type: "text", text: "```json\n" + JSON.stringify(notes) + "\n```" },
        ],
        stop_reason: "end_turn",
        usage: { input_tokens: 55, output_tokens: 20 },
      }),
      { status: 200 },
    ),
  );
  vi.stubGlobal("fetch", mock);
  const result = await anthropic.generate(
    "test-key",
    "claude-sonnet-4-5",
    transcript,
    "summary",
    "English",
    "short",
  );
  expect(result.value.sections[0].sourceIds).toEqual(["seg-1"]);
  expect(result.inputTokens).toBe(55);
  expect(result.outputTokens).toBe(20);
  const [url, init] = mock.mock.calls[0];
  expect(url).toBe("https://api.anthropic.com/v1/messages");
  expect(init.headers["x-api-key"]).toBe("test-key");
  expect(init.headers["anthropic-version"]).toBe("2023-06-01");
  expect(init.headers["anthropic-dangerous-direct-browser-access"]).toBe(
    "true",
  );
  const body = JSON.parse(init.body);
  expect(body.max_tokens).toBe(8192);
  expect(body.messages[0].content).toContain("SOURCE TRANSCRIPT");
});
