# NoteRelay

NoteRelay is a local-first Chrome extension prototype for recording tab or microphone audio, transcribing it with a user-supplied AI provider key (Gemini, OpenAI, Groq, Anthropic, OpenRouter, or a custom OpenAI-compatible endpoint), and organizing study material around transcript evidence.

## Review the prototype

- [Supported environments](docs/SUPPORT.md) explains what the preview covers.
- [Verification evidence](docs/TESTING.md) separates deterministic checks from browser and manual verification.
- [Privacy notes](docs/PRIVACY.md) explain local storage and the external transcription boundary.

A local-first Chrome extension for tab audio and classroom microphone recordings. Save the audio first, transcribe with your own AI provider key, and create study materials that link back to their transcript evidence.

> **0.4.0 (branch `rebuild/v0.3-local-first`):** adds multi-provider support — choose transcription and notes providers independently (Gemini, OpenAI, Groq, Anthropic, OpenRouter, custom OpenAI-compatible), with per-provider keys. Existing Gemini users keep working unchanged; a saved Gemini key migrates automatically.
>
> **0.3.1 rebuild:** adds audio import, a labelled sample lecture, preflight + markers, speaker labels, vocabulary, course grouping, accent-insensitive library search, glossary/chapter formats, study mode with local review state, SRT/VTT/flashcard-CSV exports, a full re-importable library backup, and light/dark themes — on the same local database, so existing lectures migrate in place. Hosted sharing/billing remain stage 2/3 design ([docs/STORE_AND_PAID.md](docs/STORE_AND_PAID.md)); evaluation honesty notes in [docs/EVALUATION.md](docs/EVALUATION.md).
>
> **0.2.0 preview:** desktop Chrome, one recording at a time. This is an engineering prototype, not a universal course-platform integration. Read [supported environments and limits](docs/SUPPORT.md) and [verification evidence](docs/TESTING.md).

<p>
  <img src="docs/media/interface-preview.png" alt="NoteRelay interface preview (light)" width="360">
  <img src="docs/media/dark-mode.png" alt="NoteRelay dark mode: sample flashcards with answers hidden until reveal" width="360">
</p>

*Light and dark themes. Screenshots rendered from the bundled application with mocked Chrome APIs; sample lecture shown.*

_UI preview only; capture verification status is documented below._

## Study documents: new in 0.2.0

In **Notes**, choose **Add to study document** to create a collection or add a lecture to an existing one. Each video becomes a chapter titled from the original lecture. In **Documents**, rename/reorder/remove chapters and **Save document**. Then **Export PDF** for a selectable-text file, or export a `.noterelay.json` editable backup to reopen on another device. No copying/pasting, LaTeX installation, extra AI calls, or hosted service is needed.

[Study document guide, limits, and safe update instructions](docs/STUDY_DOCUMENTS.md). Saving locally does not update a previously downloaded PDF.

## What it does

- Choose **Browser tab** or **Microphone** before recording; select an input device.
- Start, pause, resume, and stop capture from a side panel.
- Save mono PCM audio to IndexedDB approximately every second. The offscreen engine keeps recording when the interface closes.
- Recover committed audio after a capture-engine interruption. No claim of zero data loss.
- Transcribe saved audio in bounded 30-second requests to your chosen transcription provider. Optionally send saved windows progressively while recording.
- Store transcripts independently; edits create new versions.
- Generate summaries, detailed notes, key concepts, takeaways, study guides, flashcards, and quizzes from text without retranscribing.
- Follow approximate source timestamps to a supported HTML5 player, or play a saved-audio excerpt.
- Keep a local lecture Library. Export TXT, Markdown, session JSON, usage measurements, and 10-minute WAV parts.
- Delete audio while keeping transcripts and notes.

## Install from source

Requirements: Node.js 22+, npm, Python 3 for ZIP packaging, and desktop Chrome 116+ (test the current stable version).

```bash
git clone https://github.com/MOULAYID/NoteRelay.git
cd NoteRelay
npm ci
npm run check
npm run package
```

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked** and select the generated `dist` directory.
4. Pin NoteRelay. Open a normal video webpage, then click the NoteRelay toolbar icon.
5. Open Settings (gear), choose transcription/notes providers, paste the matching API key(s), choose models, and save.
6. For a classroom recording, open **Microphone setup**, explicitly grant microphone permission, then select Microphone in the panel.

`artifacts/NoteRelay-0.4.0.zip` contains the unpacked extension files. Extract it before loading it into Chrome. This repository is not yet a Chrome Web Store listing.

## AI providers

Transcription and notes providers are chosen independently in Settings, each with its own API key and editable model ID. Existing Gemini setups are unchanged: both providers default to Gemini and a previously saved Gemini key is migrated automatically.

| Provider                   | Transcription | Notes | Default models                                       | Get a key                                                                          |
| -------------------------- | ------------- | ----- | ---------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Gemini                     | Yes           | Yes   | `gemini-3.5-flash-lite` / `gemini-3.5-flash-lite`    | [aistudio.google.com/apikey](https://aistudio.google.com/apikey)                   |
| OpenAI                     | Yes           | Yes   | `whisper-1` / `gpt-4o-mini`                          | [platform.openai.com/api-keys](https://platform.openai.com/api-keys)               |
| Groq                       | Yes           | Yes   | `whisper-large-v3-turbo` / `llama-3.3-70b-versatile` | [console.groq.com/keys](https://console.groq.com/keys)                             |
| Anthropic                  | No            | Yes   | — / `claude-sonnet-4-5`                              | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) |
| OpenRouter                 | No            | Yes   | — / `openai/gpt-4o-mini`                             | [openrouter.ai/keys](https://openrouter.ai/keys)                                   |
| Custom (OpenAI-compatible) | Yes           | Yes   | you enter both                                       | your endpoint operator                                                             |

For a custom endpoint, enter an https base URL (for example `https://example.com/v1`) supporting `/audio/transcriptions` and/or `/chat/completions`; saving asks Chrome for permission to contact that origin. Anthropic and OpenRouter cannot be selected for transcription.

Each user supplies their own keys. Without **Remember key on this device**, keys are stored in `chrome.storage.session` until the browser session ends. Remembered keys use trusted-context-only local extension storage. Neither is an encrypted credential vault. Keys are never synchronized, sent to page content scripts, exported, or bundled.

Privacy boundary: audio windows are sent only to your chosen transcription provider, and transcript text (with language choice and vocabulary) only to your chosen notes provider, and only when you process a lecture. Recording, import, search, study mode and exports need no key and stay local.

Gemini uses the **GenerateContent** REST API with audio input and validated JSON output; use **Load available models** to inspect models for your key and **Test transcription audio** to send 0.25 seconds of synthetic WAV silence. Dedicated Gemini Transcribe/Live models use different protocols and are not adapters in this release. OpenAI/Groq/OpenRouter/custom notes use chat completions with JSON-object responses; OpenAI/Groq/custom transcription uses the audio transcriptions endpoint with segment timestamps. Anthropic notes use the Messages API with your key sent directly from the extension.

Honest verification status: Gemini transcription/notes were live-tested with a real key during development. The other providers are unit-tested with mocked responses only and have **not** been live-verified against real accounts yet; model availability, quotas and billing are each provider's. A free API key is not a guarantee of free usage. See [privacy](docs/PRIVACY.md) and [official references](docs/REFERENCES.md).

Progressive uploads are **off by default**. Enable them in Settings only if you want committed audio sent to your transcription provider while recording. Otherwise, stop and click **Transcribe saved audio**. Notes generation sends the saved transcript, not the audio.

## First working demonstration

1. Record 5–10 seconds of your own speech or licensed lecture audio.
2. Pause/resume, close/reopen the panel, then stop.
3. In Library, export the saved WAV part and play it independently.
4. Add your key and transcribe. Inspect the text before generating notes.
5. Generate a summary, then a quiz. These tasks reuse the transcript.
6. Click a timestamp: supported video navigation is approximate; saved audio is the fallback.
7. Edit the transcript and save a new version. Previous notes retain their original transcript version.

Do not use recordings you lack permission to make or redistribute. Ask the teacher and follow institution rules for classroom use.

## Development and checks

```bash
npm run dev          # rebuild the extension; reload it in chrome://extensions
npm run typecheck
npm run lint
npm test             # deterministic unit/storage/provider tests; no API key
npm run build
npx playwright install --with-deps chromium
npm run test:e2e      # real extension with fake microphone; no Google requests
npm run package
python3 benchmarks/evaluate.py benchmarks/fixtures/synthetic-pairs.json
```

Use `CHROMIUM_PATH=/path/to/chromium npm run test:e2e` for a compatible local browser. CI checks types, lint, deterministic tests, the bundle, browser tests, and uploads an extension artifact. Paid/live-provider tests are deliberately excluded.

## Architecture and project guide

- [Architecture, schema, and design decisions](docs/ARCHITECTURE.md)
- [Milestones and acceptance criteria](docs/ROADMAP.md)
- [Testing, benchmarks, and evidence](docs/TESTING.md)
- [Support and known limitations](docs/SUPPORT.md)
- [Privacy](docs/PRIVACY.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

There is no hosted backend, account system, telemetry, or subscription service. The source is MIT licensed; dependency licenses remain applicable.

## Updating an installed preview without losing saved lectures

Replace the files **inside the same folder originally loaded into Chrome**, then click **Reload** on the existing NoteRelay card in `chrome://extensions`. Do not remove the extension or load a separate new folder if you need to retain its data. Stop recording and export important audio first.

For the 0.1.1 model-access fix: Settings → Use current defaults → Test transcription audio → Save settings. For an existing failed recording, return to Transcript and choose **Create new transcription version**. Failed tasks retain their original model; retrying them alone does not adopt a newly selected model. The old audio/transcripts/notes are preserved. HTTP diagnostics show a code and safe explanation without echoing provider payloads.
