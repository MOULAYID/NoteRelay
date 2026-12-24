# Privacy notice — NoteRelay preview

NoteRelay has no developer-operated server, analytics tracker, account system, or advertising SDK.

## Data on your device

The extension stores recorded audio, lecture title, selected source, sanitized source page URL, timing observations, transcript versions, generated notes, job state, and usage measurements in its own Chrome profile storage. Microphone device selection is not synchronized. API keys are session-only unless you explicitly select local retention.

Recordings are local-first, not necessarily local-only: starting recording alone does not upload audio when progressive processing is disabled. Enabling progressive transcription explicitly sends committed windows to Google. Clicking transcription sends saved audio. Generating notes sends transcript text and source IDs. A notes connection test sends a small text request. Audio testing sends 0.25 seconds of synthetic silence, not any saved lecture. Model discovery sends only an authenticated metadata request. The user's Google project credentials authenticate those requests.

The extension does not attach unrelated browsing history, unrelated tabs, or microphone input in tab mode. A captured tab may itself play multiple audio sources; capture includes its mixed audio. Microphone mode can record nearby people. Use the appropriate permissions and institution rules.

## Third-party processing

AI requests go only to the provider the user selects in Settings (Gemini, OpenAI, Groq, Anthropic, OpenRouter, or a custom OpenAI-compatible endpoint), under the user's own API account with that provider. Audio is sent only to the chosen transcription provider; transcript text only to the chosen notes provider. Provider policies, quotas, billing, retention, region, and applicable terms govern this processing. Do not assume a free quota is available or appropriate for public distribution. Review the provider's official terms before release or use with sensitive material.

API transport uses HTTPS. NoteRelay does not claim EU-only processing, zero provider retention, automatic GDPR compliance, or an encrypted local vault. Public distribution requires a reviewed privacy notice matching the actual release.

## Control and deletion

Library can delete audio independently or delete an entire lecture. Existing exports are outside extension control. API key removal clears both local and session stores. Chrome profile removal/uninstall may remove all stored recordings; export first. Browser backups or provider retention may have separate lifecycles.

## Logs and diagnostics

No transcript, audio, request body, or key is intentionally logged. Stored processing errors are generic and sanitized. Usage export includes provider token counts, task type/status/attempts, model ID, elapsed time, and timestamps; review exports before sharing.

## Study documents

Collected chapters retain a local snapshot of notes, lecture title, original source URL where applicable, source timestamps, and model/version metadata. Document editing, PDF creation, and source backup/import do not send content to Google or any other server. Fonts and executable PDF dependencies are bundled locally. Optional Save PDF as asks for a file destination only when explicitly invoked; NoteRelay does not retain a file handle to silently overwrite future exports.

Deleting an original lecture does not delete its snapshots in study documents. Delete those documents/chapters separately if desired. Deleting a study document does not delete original lecture data, prior downloads, or backups. Exported PDFs and source backups include lecture content; they are not encrypted.
