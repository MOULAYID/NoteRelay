# Store listing draft, permissions, and the paid path

Status: **draft for stage 3 — not submitted.** Verify current Chrome Web
Store policy, permission justifications and privacy-disclosure requirements
again immediately before any submission; store rules change.

## Listing draft

- **Name:** NoteRelay — Lecture Notes by Timestamp
- **Summary:** Record or import a lecture, transcribe it with your own
  Gemini key, and study from notes that link back to the exact moment.
- **Description points:** local-first library, no account for recording /
  editing / export; tab + microphone capture with preflight; audio import;
  searchable timestamped transcript with speakers and markers; summaries,
  chapters, glossary, flashcards, quiz and study mode with source links;
  TXT/SRT/VTT/Markdown/PDF/CSV exports and a full re-importable backup;
  light/dark themes. Transcription uses the user's own Gemini API key and
  Google quota/billing; record only when authorized.
- **Screenshots to capture from the real build:** capture preflight,
  transcript with markers, study mode, library search, export/backup,
  settings privacy. Never mock data presented as a real lecture; the
  labelled sample lecture is acceptable if captioned as a sample.

## Permission explanations (current manifest)

| Permission | Why |
| --- | --- |
| `tabCapture` | Record the active tab's audio after the user clicks Start |
| `offscreen` | Keep recording/processing alive when the panel closes |
| `sidePanel` | The capture/workspace interface |
| `storage` + `unlimitedStorage` | Local library in IndexedDB; lectures are large |
| `activeTab` + `scripting` | Read/seek the supported video player on user action |
| `alarms` | Resume persisted processing jobs after service-worker sleep |
| host: `generativelanguage.googleapis.com` | Gemini requests with the user's key, only on user action |

No analytics, no account, no NoteRelay server in the free local release.
Audio/transcripts/titles are never sent anywhere except the Gemini
requests the user explicitly starts.

## Stage 2/3 design (not built, not promised in the UI)

- **Sharing:** separate hosted service; user picks exact notes/transcript,
  previews the shared page, can redact names/passages first; recordings
  private by default; expiring, revocable read-only links; viewer works on
  mobile without the extension. Revocation stops link access; it cannot
  erase copies already downloaded — say so in the UI.
- **Sync + paid transcription:** same service, credentials server-side,
  backend-enforced quotas and per-document access checks.
- **Billing:** established hosted checkout (e.g. Stripe Checkout / Lemon
  Squeezy — choose at build time), configurable pricing, usage meter,
  renewal/cancellation in-product. Never promise unlimited processing.
- **Plan boundary:** free = local recording, import, editing, study tools,
  exports, backup — forever, including after a paid plan ends. Paid adds
  hosted transcription minutes, sync and managed sharing only.
- **Verification gates:** only chosen content is shared; expired/revoked
  links fail; unauthorized users cannot read private documents; upgrade,
  cancel and plan-end keep local data and exports accessible; billing in
  test mode first.
