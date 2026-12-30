import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { useData } from "./use-data";
import { AddToDocument, StudyDocuments } from "./study-documents";
import {
  db,
  readPCM,
  removeAudio,
  removeSession,
  deleteLibrary,
} from "../storage/db";
import { importAudioFile } from "../audio/import";
import {
  exportLibraryBackup,
  importLibraryBackup,
  parseLibraryBackup,
} from "../storage/backup";
import {
  addMarker,
  flashcardsFromNotes,
  flashcardsToCSV,
  notesToMarkdown,
  sampleLecture,
  sessionMatches,
  transcriptToSRT,
  transcriptToText,
  transcriptToVTT,
} from "../domain/study";
import {
  getSettings,
  getKey,
  getKeys,
  saveSettings,
  deleteKey,
  type ApiKeys,
} from "../storage/settings";
import {
  DEFAULT_SETTINGS,
  id,
  stamp,
  type Session,
  type Settings,
  type Transcript,
  type Notes,
  type NoteFormat,
  type Segment,
  type ProviderId,
} from "../domain/types";
import { safeError } from "../domain/validation";
import {
  enqueueTranscription,
  restartTranscription,
  enqueueNotes,
  retryFailed,
} from "../jobs/queue";
import { wavHeader } from "../audio/pcm";
import { listModels, type AvailableModel } from "../providers/gemini";
import { testConnection } from "../providers/index";
import {
  NOTES_PROVIDERS,
  TRANSCRIPTION_PROVIDERS,
  normalizeCustomBaseUrl,
  providerInfo,
} from "../providers/registry";
import "./style.css";
async function command(data: Record<string, unknown>) {
  const result = await chrome.runtime.sendMessage(data);
  if (result?.error) throw new Error(`NR:${result.error}`);
  return result;
}
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
function App() {
  const [models, setModels] = useState<AvailableModel[]>([]);
  const path = location.pathname;
  const settingsPage = path.includes("settings"),
    micPage = path.includes("microphone"),
    wide = path.includes("library");
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS),
    [source, setSource] = useState<"tab" | "microphone">("tab"),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [device, setDevice] = useState("");
  const [view, setView] = useState<
      "transcript" | "notes" | "library" | "documents"
    >(
      new URLSearchParams(location.search).get("view") === "documents"
        ? "documents"
        : "transcript",
    ),
    [selected, setSelected] = useState(""),
    [selectedTranscript, setSelectedTranscript] = useState(""),
    [selectedNotes, setSelectedNotes] = useState("");
  const [documentId, setDocumentId] = useState<string>();
  const [captureOpen, setCaptureOpen] = useState<boolean | null>(null);
  const [documentsDirty, setDocumentsDirty] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [keyInputs, setKeyInputs] = useState<ApiKeys>({}),
    [hasKeys, setHasKeys] = useState<Partial<Record<ProviderId, boolean>>>({});
  const [query, setQuery] = useState(""),
    [libQuery, setLibQuery] = useState(""),
    [courseFilter, setCourseFilter] = useState(""),
    [authorized, setAuthorized] = useState(false),
    [speed, setSpeed] = useState(1),
    [revealed, setRevealed] = useState<Record<string, boolean>>({}),
    [edit, setEdit] = useState<Segment[] | null>(null),
    [format, setFormat] = useState<NoteFormat>("summary"),
    [language, setLanguage] = useState("English"),
    [length, setLength] = useState("medium"),
    [part, setPart] = useState(0);
  const [engine, setEngine] = useState<{
    active?: boolean;
    sessionId?: string;
    level?: number;
    paused?: boolean;
  }>({});
  const [audio, setAudio] = useState(""),
    [audioLabel, setAudioLabel] = useState("");
  const player = useRef<HTMLAudioElement>(null);
  const sessions = useData(
    () => db.sessions.orderBy("createdAt").reverse().toArray(),
    [],
    [] as Session[],
  );
  const session =
    sessions.find((s) => s.id === selected) ||
    sessions.find((s) => s.id === engine.sessionId) ||
    sessions[0];
  const transcripts = useData(
    () =>
      session
        ? db.transcripts
            .where("sessionId")
            .equals(session.id)
            .sortBy("createdAt")
        : Promise.resolve([]),
    [session?.id],
    [] as Transcript[],
  );
  const notes = useData(
    () =>
      session
        ? db.notes.where("sessionId").equals(session.id).sortBy("createdAt")
        : Promise.resolve([]),
    [session?.id],
    [] as Notes[],
  );
  const jobs = useData(
    () =>
      session
        ? db.jobs.where("sessionId").equals(session.id).toArray()
        : Promise.resolve([]),
    [session?.id],
    [] as import("../domain/types").Job[],
  );
  const allTranscripts = useData(
    () => db.transcripts.toArray(),
    [],
    [] as Transcript[],
  );
  const allNotes = useData(() => db.notes.toArray(), [], [] as Notes[]);
  const transcript =
    transcripts.find((t) => t.id === selectedTranscript) || transcripts.at(-1);
  const note = notes.find((n) => n.id === selectedNotes) || notes.at(-1);
  const reviews = useData(
    () =>
      note
        ? db.reviews.where("notesId").equals(note.id).toArray()
        : Promise.resolve([]),
    [note?.id],
    [] as import("../domain/types").ReviewState[],
  );
  const courses = [
    ...new Set(sessions.map((x) => x.course).filter(Boolean)),
  ] as string[];
  const active =
    !!session && ["starting", "recording", "paused"].includes(session.state);
  const activeOther = engine.active && engine.sessionId !== session?.id;
  const transcriptionInfo = providerInfo(settings.transcriptionProvider);
  const notesInfo = providerInfo(settings.notesProvider);
  const distinctProviders = [
    ...new Set([settings.transcriptionProvider, settings.notesProvider]),
  ];
  const hasTranscriptionKey = !!hasKeys[settings.transcriptionProvider];
  const hasNotesKey = !!hasKeys[settings.notesProvider];
  async function refreshKeys() {
    const keys = await getKeys();
    setHasKeys(
      Object.fromEntries(
        Object.entries(keys).map(([provider, value]) => [provider, !!value]),
      ),
    );
  }
  async function resolveKey(provider: ProviderId) {
    return keyInputs[provider]?.trim() || (await getKey(provider));
  }
  function switchProvider(
    kind: "transcriptionProvider" | "notesProvider",
    next: ProviderId,
  ) {
    const previous = providerInfo(settings[kind]);
    const modelField =
      kind === "transcriptionProvider" ? "transcriptionModel" : "summaryModel";
    const previousDefault =
      kind === "transcriptionProvider"
        ? previous.defaultTranscriptionModel
        : previous.defaultNotesModel;
    const nextDefault =
      kind === "transcriptionProvider"
        ? providerInfo(next).defaultTranscriptionModel
        : providerInfo(next).defaultNotesModel;
    setSettings({
      ...settings,
      [kind]: next,
      ...(settings[modelField] === previousDefault || !settings[modelField]
        ? { [modelField]: nextDefault }
        : {}),
    });
  }
  useEffect(() => {
    void getSettings().then(setSettings);
    void refreshKeys();
    void navigator.mediaDevices
      .enumerateDevices()
      .then((ds) => setDevices(ds.filter((d) => d.kind === "audioinput")))
      .catch(() => {});
    const poll = () =>
      void command({ type: "STATUS" })
        .then(setEngine)
        .catch(() => {});
    poll();
    const timer = setInterval(poll, 1000);
    const refreshSettings = () => {
      void getSettings().then(setSettings);
      void refreshKeys();
    };
    chrome.storage.onChanged?.addListener(refreshSettings);
    return () => {
      clearInterval(timer);
      chrome.storage.onChanged?.removeListener(refreshSettings);
    };
  }, []);
  useEffect(() => {
    const current = sessions.find((s) => s.id === engine.sessionId);
    if (
      engine.active &&
      current &&
      (current.source === "tab" || current.source === "microphone")
    )
      setSource(current.source);
  }, [engine.sessionId, engine.active, sessions]);
  useEffect(() => {
    const dark =
      settings.theme === "dark" ||
      (settings.theme === "system" &&
        matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [settings.theme]);
  useEffect(() => {
    if (player.current) player.current.playbackRate = speed;
  }, [speed, audio]);
  useEffect(() => {
    setEdit(null);
    setPart(0);
    setAudio("");
    setSelectedTranscript("");
    setSelectedNotes("");
  }, [session?.id]);
  useEffect(
    () => () => {
      if (audio) URL.revokeObjectURL(audio);
    },
    [audio],
  );
  async function perform(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(safeError(e));
    } finally {
      setBusy(false);
    }
  }
  async function allowMic() {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    s.getTracks().forEach((t) => t.stop());
    setDevices(
      (await navigator.mediaDevices.enumerateDevices()).filter(
        (d) => d.kind === "audioinput",
      ),
    );
    setMessage(
      "Microphone permission granted. You can return to the side panel.",
    );
  }
  async function start() {
    const result = await command({
      type: "START",
      source,
      deviceId: device || undefined,
      progressive: settings.progressive,
    });
    setAuthorized(false);
    setSelected(result.sessionId);
    setView("transcript");
  }
  async function transcribe() {
    if (!session) return;
    if (!(await getKey(settings.transcriptionProvider)))
      throw new Error(
        `NR:Add your ${transcriptionInfo.label} key in Settings first.`,
      );
    await enqueueTranscription(session.id, settings, !active);
    await command({ type: "RUN_JOBS" });
    setMessage(
      `Audio queued for ${transcriptionInfo.label} transcription. Your local recording is retained.`,
    );
  }
  async function generate() {
    if (!session || !transcript) return;
    if (!(await getKey(settings.notesProvider)))
      throw new Error(`NR:Add your ${notesInfo.label} key in Settings first.`);
    await enqueueNotes(
      session.id,
      transcript.id,
      settings,
      format,
      language,
      length,
    );
    await command({ type: "RUN_JOBS" });
    setMessage("Notes queued using your saved transcript.");
    setView("notes");
  }
  async function playback(time: number) {
    if (!session) return;
    const result = await command({
      type: "SEEK",
      sessionId: session.id,
      audioTime: time,
    });
    if (result?.ok) {
      setMessage("Video position updated (approximate).");
      return;
    }
    if (session.audioDeleted)
      throw new Error(
        "NR:Original-video navigation is unavailable and saved audio was deleted.",
      );
    const start = Math.max(0, Math.floor(time * session.sampleRate));
    const end = Math.min(session.totalSamples, start + session.sampleRate * 60);
    if (start >= end) throw new Error("NR:No saved audio at this position.");
    const pcm = await readPCM(session.id, start, end);
    setAudio(
      URL.createObjectURL(
        new Blob([wavHeader(end - start, session.sampleRate), ...pcm], {
          type: "audio/wav",
        }),
      ),
    );
    setAudioLabel(`Saved audio from ${stamp(time)} · up to 1 minute`);
    setMessage(
      "Original-video seeking unavailable. Playing the saved audio excerpt.",
    );
  }
  async function exportAudio() {
    if (!session) return;
    const start = part * 600 * session.sampleRate,
      end = Math.min(session.totalSamples, start + 600 * session.sampleRate);
    const pcm = await readPCM(session.id, start, end);
    download(
      new Blob([wavHeader(end - start, session.sampleRate), ...pcm], {
        type: "audio/wav",
      }),
      `NoteRelay-${session.id}-part-${part + 1}.wav`,
    );
  }
  async function saveEdit() {
    if (!transcript || !edit) return;
    const tid = id();
    await db.transcripts.add({
      ...transcript,
      id: tid,
      parentId: transcript.id,
      createdAt: Date.now(),
      segments: edit,
      revision: transcript.revision + 1,
    });
    setSelectedTranscript(tid);
    setEdit(null);
    setMessage(
      "Saved as a new transcript version. Existing notes retain their original source version.",
    );
  }
  async function importFile(file: File) {
    const imported = await importAudioFile(file, (f) =>
      setMessage(`Importing audio locally… ${Math.round(f * 100)}%`),
    );
    setSelected(imported.id);
    setView("transcript");
    setMessage(
      "Audio imported and saved locally. Play it back, export it, or transcribe it when ready.",
    );
  }
  async function addSample() {
    const sample = sampleLecture();
    await db.transaction(
      "rw",
      db.sessions,
      db.transcripts,
      db.notes,
      async () => {
        await db.sessions.add(sample.session);
        await db.transcripts.add(sample.transcript);
        await db.notes.bulkAdd(sample.notes);
      },
    );
    setSelected(sample.session.id);
    setView("notes");
    setMessage(
      "Sample lecture added. Try study mode, search, and exports — no account or key needed.",
    );
  }
  async function markMoment(at?: number) {
    const target =
      at !== undefined
        ? session
        : sessions.find((x) => x.id === engine.sessionId) || session;
    if (!target) return;
    const seconds = at ?? target.totalSamples / target.sampleRate;
    await db.sessions.update(target.id, {
      markers: addMarker(target, seconds),
      updatedAt: Date.now(),
    });
    setMessage(`Marker saved at ${stamp(seconds)}.`);
  }
  async function backupExport() {
    const backup = await exportLibraryBackup();
    download(
      new Blob([JSON.stringify(backup)], { type: "application/json" }),
      `NoteRelay-backup-${new Date().toISOString().slice(0, 10)}.noterelay-backup.json`,
    );
    setMessage(
      `Backup exported: ${backup.sessions.length} lectures with audio, transcripts, notes and documents. It contains no API key. Keep it somewhere private.`,
    );
  }
  async function backupImport(file: File) {
    if (file.size > 1024 * 1024 * 1024)
      throw new Error(
        "NR:Backup is over 1 GB. Split the library before importing.",
      );
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      throw new Error("NR:That backup file is not valid JSON.");
    }
    const result = await importLibraryBackup(parseLibraryBackup(raw));
    setView("library");
    setMessage(
      `Backup imported as new copies: ${result.sessions} lectures, ${result.documents} study documents. Nothing existing was overwritten.`,
    );
  }
  async function reviewCard(cardKey: string, status: "known" | "review") {
    if (!note) return;
    await db.reviews.put({
      id: `${note.id}:${cardKey}`,
      notesId: note.id,
      cardKey,
      status,
      updatedAt: Date.now(),
    });
  }
  function exportText(
    kind: "transcript" | "notes" | "json" | "srt" | "vtt" | "csv",
  ) {
    if (!session) return;
    if (kind === "json") {
      download(
        new Blob([JSON.stringify({ session, transcripts, notes }, null, 2)], {
          type: "application/json",
        }),
        `NoteRelay-${session.id}.json`,
      );
      return;
    }
    if (kind === "srt" || kind === "vtt") {
      if (!transcript) return;
      download(
        new Blob(
          [
            kind === "srt"
              ? transcriptToSRT(transcript.segments)
              : transcriptToVTT(transcript.segments),
          ],
          { type: "text/plain;charset=utf-8" },
        ),
        `NoteRelay-${session.id}.${kind}`,
      );
      return;
    }
    if (kind === "csv") {
      if (!note) return;
      download(
        new Blob(
          [
            flashcardsToCSV(
              note,
              transcripts.find((t) => t.id === note.transcriptId),
            ),
          ],
          {
            type: "text/csv;charset=utf-8",
          },
        ),
        `NoteRelay-flashcards.csv`,
      );
      return;
    }
    const text =
      kind === "transcript"
        ? transcript && transcriptToText(session, transcript)
        : note &&
          notesToMarkdown(
            note,
            transcripts.find((t) => t.id === note.transcriptId),
          );
    if (text)
      download(
        new Blob([text], { type: "text/plain;charset=utf-8" }),
        `NoteRelay-${kind}.${kind === "notes" ? "md" : "txt"}`,
      );
  }
  const header = (
    <header>
      <a className="brand" href="index.html">
        <svg className="brand-icon" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3" y="4" width="3" height="16" rx="1.5" />
          <rect x="8.5" y="7" width="3" height="10" rx="1.5" />
          <rect x="14" y="4" width="3" height="16" rx="1.5" />
          <rect x="19.5" y="9" width="2" height="6" rx="1" />
        </svg>
        NoteRelay
      </a>
      <button
        className="icon-button"
        aria-label="Toggle dark theme"
        onClick={() =>
          void perform(async () => {
            const next = {
              ...settings,
              theme: (document.documentElement.dataset.theme === "dark"
                ? "light"
                : "dark") as Settings["theme"],
            };
            setSettings(next);
            await saveSettings(next);
          })
        }
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 3a9 9 0 1 0 0 18V3z" fill="currentColor" />
          <circle
            cx="12"
            cy="12"
            r="9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          />
        </svg>
      </button>
      <button
        className="icon-button"
        aria-label="Open settings"
        onClick={() =>
          void perform(async () => {
            await command({ type: "OPEN", page: "settings" });
          })
        }
      >
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
        >
          <path d="M10.3 4.1 10 2.6h4l-.3 1.5a7.6 7.6 0 0 1 2 1.2l1.4-.6 2.8 2.8-.6 1.4c.5.6.9 1.3 1.2 2l1.5.3v4l-1.5.3a7.6 7.6 0 0 1-1.2 2l.6 1.4-2.8 2.8-1.4-.6a7.6 7.6 0 0 1-2 1.2l.3 1.5h-4l.3-1.5a7.6 7.6 0 0 1-2-1.2l-1.4.6-2.8-2.8.6-1.4a7.6 7.6 0 0 1-1.2-2L2 16.2v-4l1.5-.3c.3-.7.7-1.4 1.2-2L4.1 8.5l2.8-2.8 1.4.6c.6-.5 1.3-.9 2-1.2z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
    </header>
  );
  const alerts = (
    <div aria-live="polite">
      {error && (
        <div role="alert" className="notice danger">
          {error}
        </div>
      )}
      {message && <div className="notice success">{message}</div>}
    </div>
  );
  if (settingsPage || micPage)
    return (
      <main className="settings-shell">
        {header}
        <div className="eyebrow">YOUR WORKSPACE</div>
        <h1>{micPage ? "Microphone setup" : "Settings"}</h1>
        <p className="muted">
          Your recordings stay on this device. Audio goes only to your chosen
          transcription provider, and transcript text only to your chosen notes
          provider, when you choose to process a lecture.
        </p>
        {alerts}
        {micPage ? (
          <section className="card">
            <h2>Record a classroom lecture</h2>
            <p>
              Use this page to grant microphone access. Ask the teacher for
              permission and follow your institution’s recording rules.
            </p>
            <button disabled={busy} onClick={() => void perform(allowMic)}>
              Allow microphone access
            </button>
            <p className="muted">
              The permission test stops immediately. No audio is stored or
              uploaded.
            </p>
            {devices.map((d) => (
              <p key={d.deviceId}>🎙 {d.label || "Microphone"}</p>
            ))}
          </section>
        ) : (
          <>
            <section className="card">
              <h2>AI providers</h2>
              <p className="muted">
                Bring your own API keys. Requests use your provider
                account&rsquo;s quota and billing. Audio is sent only to the
                transcription provider; transcript text only to the notes
                provider. Recording, import, search, study mode and exports need
                no key. Connection tests never send a saved lecture (Gemini
                transcription testing sends 0.25 seconds of synthetic silence).
              </p>
              <div className="fields">
                <label>
                  Transcription provider
                  <select
                    value={settings.transcriptionProvider}
                    onChange={(e) =>
                      switchProvider(
                        "transcriptionProvider",
                        e.target.value as ProviderId,
                      )
                    }
                  >
                    {TRANSCRIPTION_PROVIDERS.map((provider) => (
                      <option key={provider} value={provider}>
                        {providerInfo(provider).label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Notes provider
                  <select
                    value={settings.notesProvider}
                    onChange={(e) =>
                      switchProvider(
                        "notesProvider",
                        e.target.value as ProviderId,
                      )
                    }
                  >
                    {NOTES_PROVIDERS.map((provider) => (
                      <option key={provider} value={provider}>
                        {providerInfo(provider).label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="hint">
                Anthropic and OpenRouter generate notes only; they do not
                transcribe audio here.
              </p>
              {distinctProviders.includes("custom") && (
                <label>
                  Custom base URL
                  <input
                    type="url"
                    placeholder="https://example.com/v1"
                    value={settings.customBaseUrl}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        customBaseUrl: e.target.value,
                      })
                    }
                  />
                  <span className="hint">
                    An OpenAI-compatible endpoint supporting
                    /audio/transcriptions and/or /chat/completions. Must use
                    https. Saving asks Chrome for permission to contact this
                    origin.
                  </span>
                </label>
              )}
              {distinctProviders.map((provider) => {
                const info = providerInfo(provider);
                return (
                  <div key={provider}>
                    <label>
                      {info.label} API key
                      <input
                        type="password"
                        autoComplete="off"
                        placeholder={
                          hasKeys[provider]
                            ? "A key is configured — enter to replace"
                            : `Paste your ${info.label} API key`
                        }
                        value={keyInputs[provider] ?? ""}
                        onChange={(e) =>
                          setKeyInputs({
                            ...keyInputs,
                            [provider]: e.target.value,
                          })
                        }
                      />
                    </label>
                    <div className="button-row">
                      {info.keySignupUrl && (
                        <a
                          href={info.keySignupUrl}
                          target="_blank"
                          rel="noreferrer"
                        >
                          Get a {info.label} key ↗
                        </a>
                      )}
                      {hasKeys[provider] && (
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() =>
                            void perform(async () => {
                              await deleteKey(provider);
                              setKeyInputs({ ...keyInputs, [provider]: "" });
                              await refreshKeys();
                              setMessage(`${info.label} API key removed.`);
                            })
                          }
                        >
                          Remove {info.label} key
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.rememberKey}
                  onChange={(e) =>
                    setSettings({ ...settings, rememberKey: e.target.checked })
                  }
                />
                Remember key on this device
              </label>
              <p className="hint">
                Without this option, keys last for this browser session. Device
                storage is not a secure vault. Keys are never synchronized or
                exported.
              </p>
              <div className="fields">
                <label>
                  Transcription model
                  <input
                    list="transcription-models"
                    value={settings.transcriptionModel}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        transcriptionModel: e.target.value,
                      })
                    }
                  />
                </label>
                <label>
                  Notes model
                  <input
                    list="notes-models"
                    value={settings.summaryModel}
                    onChange={(e) =>
                      setSettings({ ...settings, summaryModel: e.target.value })
                    }
                  />
                </label>
              </div>
              <datalist id="transcription-models">
                {Array.from(new Set([
                  ...transcriptionInfo.transcriptionModelSuggestions,
                  ...(settings.transcriptionProvider === "gemini"
                    ? models.map((m) => m.id)
                    : []),
                ])).map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
              <datalist id="notes-models">
                {Array.from(new Set([
                  ...notesInfo.notesModelSuggestions,
                  ...(settings.notesProvider === "gemini"
                    ? models.map((m) => m.id)
                    : []),
                ])).map((model) => (
                  <option key={model} value={model} />
                ))}
              </datalist>
              <div className="button-row">
                {distinctProviders.includes("gemini") && (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        const available = await listModels(
                          await resolveKey("gemini"),
                        );
                        setModels(available);
                        setMessage(
                          `${available.length} Gemini GenerateContent models loaded. Listing alone does not verify billing or inference access.`,
                        );
                      })
                    }
                  >
                    Load available models
                  </button>
                )}
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => {
                    setSettings({
                      ...settings,
                      transcriptionModel:
                        transcriptionInfo.defaultTranscriptionModel,
                      summaryModel: notesInfo.defaultNotesModel,
                    });
                    setMessage(
                      "Current default models selected. Test them, then save settings.",
                    );
                  }}
                >
                  Use current defaults
                </button>
              </div>
              <p className="hint">
                Model IDs are editable. After changing the transcription
                provider or model, save settings and choose Create new
                transcription version for an existing recording. Gemini needs a
                GenerateContent model supporting audio and structured JSON;
                dedicated Transcribe/Live adapters are not included.
              </p>
              <div className="button-row">
                <button
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      if (
                        !/^[\w./:-]+$/.test(settings.transcriptionModel) ||
                        !/^[\w./:-]+$/.test(settings.summaryModel)
                      )
                        throw new Error(
                          "NR:Enter valid transcription and notes model IDs.",
                        );
                      let permissionNote = "";
                      if (distinctProviders.includes("custom")) {
                        const base = normalizeCustomBaseUrl(
                          settings.customBaseUrl,
                        );
                        const origin = new URL(base).origin;
                        const granted = await chrome.permissions
                          ?.request({ origins: [`${origin}/*`] })
                          .catch(() => false);
                        if (!granted)
                          permissionNote = ` Chrome did not grant access to ${origin}; grant it when prompted or custom requests will fail.`;
                      }
                      const entered: ApiKeys = {};
                      for (const provider of distinctProviders) {
                        const value = keyInputs[provider]?.trim();
                        if (value) entered[provider] = value;
                      }
                      await saveSettings(settings, entered);
                      setKeyInputs({});
                      await refreshKeys();
                      setMessage(`Settings saved.${permissionNote}`);
                    })
                  }
                >
                  Save settings
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await testConnection(
                        settings.notesProvider,
                        await resolveKey(settings.notesProvider),
                        settings.summaryModel,
                        settings,
                        "notes",
                      );
                      setMessage(
                        `${notesInfo.label} notes connection succeeded.`,
                      );
                    })
                  }
                >
                  Test notes connection
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await testConnection(
                        settings.transcriptionProvider,
                        await resolveKey(settings.transcriptionProvider),
                        settings.transcriptionModel,
                        settings,
                        "transcription",
                      );
                      setMessage(
                        settings.transcriptionProvider === "gemini"
                          ? "Transcription audio request succeeded. This synthetic-silence test verifies API/audio/JSON access, not speech accuracy."
                          : `${transcriptionInfo.label} transcription access check succeeded. It verifies the key and endpoint, not transcription accuracy.`,
                      );
                    })
                  }
                >
                  {settings.transcriptionProvider === "gemini"
                    ? "Test transcription audio"
                    : `Test ${transcriptionInfo.label} transcription access`}
                </button>
              </div>
            </section>
            <section className="card">
              <h2>Recording preferences</h2>
              <label>
                Transcription language
                <select
                  value={settings.language}
                  onChange={(e) =>
                    setSettings({ ...settings, language: e.target.value })
                  }
                >
                  <option value="auto">Detect automatically</option>
                  <option value="English">English</option>
                  <option value="French">French</option>
                  <option value="English and French">English + French</option>
                </select>
              </label>
              <label>
                Vocabulary (names and technical terms, one per line)
                <textarea
                  value={settings.vocabulary}
                  placeholder={
                    "Fourier transform\nla récupération active\nDr. Nguyen"
                  }
                  onChange={(e) =>
                    setSettings({ ...settings, vocabulary: e.target.value })
                  }
                />
              </label>
              <p className="hint">
                Sent with transcription/notes requests to preserve spelling in
                French and English. Stored only on this device until you process
                a lecture.
              </p>
              <label>
                Theme
                <select
                  value={settings.theme}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      theme: e.target.value as Settings["theme"],
                    })
                  }
                >
                  <option value="system">Match system</option>
                  <option value="light">Light</option>
                  <option value="dark">Dark</option>
                </select>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={settings.progressive}
                  onChange={(e) =>
                    setSettings({ ...settings, progressive: e.target.checked })
                  }
                />
                Send saved audio to {transcriptionInfo.label} progressively
                while recording
              </label>
              <p className="hint">
                Off by default. When enabled, saved audio is sent in 30-second
                requests. Network failures do not stop recording. Save settings
                to apply.
              </p>
              <button
                className="secondary"
                onClick={() =>
                  void perform(async () => {
                    await command({ type: "OPEN", page: "microphone" });
                  })
                }
              >
                Set up microphone
              </button>
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await saveSettings(settings);
                    setMessage("Preferences saved.");
                  })
                }
              >
                Save preferences
              </button>
            </section>
            <section className="card">
              <h2>Privacy and storage</h2>
              <p>
                Audio, transcripts, and notes are kept in this Chrome profile.
                Uninstalling the extension removes local data. Export anything
                you want to keep independently.
              </p>
              <p>
                Notes are generated from the transcript and may miss visual material.
                Review important facts against the source.
              </p>
              <p>
                <strong>Stays on this device:</strong> recordings, imports,
                transcripts, notes, markers, courses, review state and backups.{" "}
                <strong>Sent only when you process a lecture:</strong> audio
                windows go to your chosen transcription provider (
                {transcriptionInfo.label}); transcript text, language choice and
                vocabulary go to your chosen notes provider ({notesInfo.label}),
                using your own API keys. There is no NoteRelay account, sync,
                sharing server or analytics in this release.
              </p>
              <div className="button-row">
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void perform(backupExport)}
                >
                  Export full backup ↓
                </button>
                <button
                  className="text-button destructive"
                  disabled={busy}
                  onClick={() => {
                    if (
                      confirm(
                        "Delete the entire local library — every recording, transcript, note and document? Export a backup first if unsure. Settings and API keys are kept.",
                      )
                    )
                      void perform(async () => {
                        await deleteLibrary();
                        setSelected("");
                        setMessage("Local library deleted.");
                      });
                  }}
                >
                  Delete entire library
                </button>
              </div>
              <p className="hint">
                Each provider&rsquo;s terms, quotas, billing and data processing
                rules apply to requests you send with your key.
              </p>
            </section>
          </>
        )}
      </main>
    );
  return (
    <main className={wide ? "workspace wide" : "workspace"}>
      {header}
      {sessions.length === 0 && (
        <div className="intro">
          <h1>Capture. Transcript. Study.</h1>
          <p className="muted">
            Record or import a lecture, then review it by timestamp — no account
            needed.
          </p>
        </div>
      )}
      {alerts}
      {(view !== "documents" || engine.active) &&
        !(engine.active || (captureOpen ?? sessions.length === 0)) && (
          <div className="capture-bar">
            <button className="full" onClick={() => setCaptureOpen(true)}>
              + New lecture
            </button>
            <label className="file-button">
              Import audio
              <input
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.opus,.webm,.flac"
                aria-label="Import audio file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void perform(async () => importFile(file));
                }}
              />
            </label>
          </div>
        )}
      {(view !== "documents" || engine.active) &&
        (engine.active || (captureOpen ?? sessions.length === 0)) && (
          <section className="capture card">
            {sessions.length > 0 && !engine.active && (
              <button
                className="text-button capture-close"
                onClick={() => setCaptureOpen(false)}
              >
                Close
              </button>
            )}
            <div className="source-toggle">
              <button
                className={source === "tab" ? "chosen" : ""}
                disabled={engine.active || busy}
                onClick={() => setSource("tab")}
              >
                Browser tab
              </button>
              <button
                className={source === "microphone" ? "chosen" : ""}
                disabled={engine.active || busy}
                onClick={() => setSource("microphone")}
              >
                Microphone
              </button>
            </div>
            {source === "microphone" && (
              <>
                <label>
                  Input device
                  <select
                    value={device}
                    disabled={engine.active}
                    onChange={(e) => setDevice(e.target.value)}
                  >
                    <option value="">Default microphone</option>
                    {devices
                      .filter((d) => d.deviceId && d.deviceId !== "default")
                      .map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label || "Microphone"}
                        </option>
                      ))}
                  </select>
                </label>
                <button
                  className="text-button"
                  onClick={() =>
                    void perform(async () => {
                      await command({ type: "OPEN", page: "microphone" });
                    })
                  }
                >
                  Grant microphone access ↗
                </button>
                <p className="hint">
                  Record with your teacher’s permission. No microphone
                  monitoring is played through speakers.
                </p>
              </>
            )}
            {!engine.active && (
              <div className="preflight" role="note">
                <strong>Before you record</strong>
                <span>
                  {source === "tab"
                    ? "NoteRelay captures only this tab's audio — not your microphone, other tabs, or your screen."
                    : "NoteRelay captures only the selected microphone."}{" "}
                  Audio is saved on this device first. Nothing is uploaded
                  unless you later choose {transcriptionInfo.label}{" "}
                  transcription
                  {settings.progressive
                    ? " (progressive upload is ON in Settings)"
                    : ""}
                  .
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={authorized}
                    onChange={(e) => setAuthorized(e.target.checked)}
                  />
                  I am authorized to record this lecture
                </label>
              </div>
            )}
            <div className="record-row">
              <span
                className={engine.active ? "record-dot live" : "record-dot"}
              />
              <div>
                <strong>
                  {engine.active
                    ? engine.paused
                      ? "Paused"
                      : "Recording"
                    : "Ready to record"}
                </strong>
                <span className="muted tiny">
                  {engine.active
                    ? (sessions.find((s) => s.id === engine.sessionId)?.title ??
                      "Starting…")
                    : source === "tab"
                      ? "Only the selected tab’s audio"
                      : "Your selected microphone"}
                </span>
              </div>
              <span className="timer">
                {stamp(
                  (sessions.find((s) => s.id === engine.sessionId)
                    ?.totalSamples ?? 0) /
                    (sessions.find((s) => s.id === engine.sessionId)
                      ?.sampleRate ?? 16000),
                )}
              </span>
            </div>
            {engine.active ? (
              <div className="button-row">
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await command({
                        type: "CONTROL",
                        action: engine.paused ? "resume" : "pause",
                      });
                    })
                  }
                >
                  {engine.paused ? "Resume" : "Pause"}
                </button>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void perform(async () => markMoment())}
                >
                  Add marker
                </button>
                <button
                  className="stop"
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await command({ type: "CONTROL", action: "stop" });
                    })
                  }
                >
                  Stop & save
                </button>
              </div>
            ) : (
              <button
                className="full"
                disabled={busy || !authorized}
                onClick={() => void perform(start)}
              >
                Start recording
              </button>
            )}
            {engine.active && (
              <div className="level-row">
                <span>Input</span>
                <meter
                  min="0"
                  max="0.5"
                  value={engine.level ?? 0}
                  aria-label="Audio input level"
                />
              </div>
            )}
            <div className="local-status">
              ✓{" "}
              {session && session.totalSamples > 0
                ? `Saved locally through ${stamp(session.totalSamples / session.sampleRate)}`
                : "Audio is saved locally before processing"}
            </div>
            {!engine.active && (
              <div className="button-row import-row">
                <label className="file-button">
                  Import audio file
                  <input
                    type="file"
                    accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg,.opus,.webm,.flac"
                    aria-label="Import audio file"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void perform(async () => importFile(file));
                    }}
                  />
                </label>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => void perform(addSample)}
                >
                  Try sample lecture
                </button>
              </div>
            )}
            {activeOther && (
              <p className="hint">
                Another lecture is recording. Controls above apply to that
                active recording.
              </p>
            )}
          </section>
        )}
      <nav aria-label="Workspace views">
        {(["transcript", "notes", "library", "documents"] as const).map((v) => (
          <button
            key={v}
            className={view === v ? "active" : ""}
            onClick={() => {
              if (
                view === "documents" &&
                documentsDirty &&
                v !== "documents" &&
                !confirm("Discard unsaved document edits?")
              )
                return;
              setDocumentsDirty(false);
              setView(v);
            }}
          >
            {v[0].toUpperCase() + v.slice(1)}
            {v === "library" && (
              <span className="count">{sessions.length}</span>
            )}
          </button>
        ))}
      </nav>
      {view !== "documents" && session && (
        <div className="session-heading">
          <strong>{session.title}</strong>
          <span className={`status ${session.state}`}>
            {session.state === "stopped" ? "Saved" : session.state}
          </span>
        </div>
      )}
      {session?.error && <div className="notice">{session.error}</div>}
      {jobs.some((j) => j.status === "pending" || j.status === "running") && (
        <div className="notice">
          Processing {jobs.filter((j) => j.status === "done").length}/
          {jobs.length} tasks ·{" "}
          {jobs.find((j) => j.error)?.error ?? "You can keep watching."}
        </div>
      )}
      {jobs.some((j) => j.status === "failed") && (
        <div className="notice danger">
          {jobs.find((j) => j.status === "failed")?.error}
          <button
            className="text-button"
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await retryFailed(session!.id);
                await command({ type: "RUN_JOBS" });
              })
            }
          >
            Retry failed tasks
          </button>
        </div>
      )}
      {audio && (
        <section className="audio-player">
          <span className="tiny">{audioLabel}</span>
          <audio controls autoPlay ref={player} src={audio} />
          <label className="speed">
            Speed
            <select
              aria-label="Playback speed"
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            >
              {[0.75, 1, 1.25, 1.5, 2].map((v) => (
                <option key={v} value={v}>
                  {v}×
                </option>
              ))}
            </select>
          </label>
        </section>
      )}
      {view === "transcript" && (
        <>
          {!transcript?.segments.length ? (
            <div className="empty">
              <span className="empty-icon">≋</span>
              <h2>Your lecture starts here</h2>
              <p>
                Record, import an audio file, or try the sample lecture above.
                Transcribed words appear here with source timestamps you can
                click to revisit the moment.
              </p>
            </div>
          ) : (
            <>
              <div className="toolbar">
                <input
                  aria-label="Search transcript"
                  placeholder="Search this transcript…"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <select
                  aria-label="Transcript version"
                  value={transcript.id}
                  onChange={(e) => {
                    setSelectedTranscript(e.target.value);
                    setEdit(null);
                  }}
                >
                  {transcripts.map((t, i) => (
                    <option key={t.id} value={t.id}>
                      Version {i + 1}
                      {t.parentId ? " · edited" : ""} · {t.status}
                    </option>
                  ))}
                </select>
              </div>
              <p className="hint">
                Timestamps are approximate. Click to seek the supported video or
                play saved audio.
              </p>
              <div className="segments">
                {(edit ?? transcript.segments)
                  .filter((s) =>
                    `${s.speaker ?? ""} ${s.text}`
                      .toLowerCase()
                      .includes(query.toLowerCase()),
                  )
                  .map((s) => (
                    <article className="segment" key={s.id}>
                      <button
                        className="timestamp"
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => playback(s.start))
                        }
                      >
                        {stamp(s.start)}
                      </button>
                      {edit ? (
                        <span className="segment-edit">
                          <input
                            aria-label={`Speaker at ${stamp(s.start)}`}
                            placeholder="Speaker (optional)"
                            value={s.speaker ?? ""}
                            onChange={(e) =>
                              setEdit(
                                edit.map((x) =>
                                  x.id === s.id
                                    ? {
                                        ...x,
                                        speaker: e.target.value || undefined,
                                      }
                                    : x,
                                ),
                              )
                            }
                          />
                          <textarea
                            aria-label={`Transcript at ${stamp(s.start)}`}
                            value={s.text}
                            onChange={(e) =>
                              setEdit(
                                edit.map((x) =>
                                  x.id === s.id
                                    ? { ...x, text: e.target.value }
                                    : x,
                                ),
                              )
                            }
                          />
                        </span>
                      ) : (
                        <p>
                          {s.speaker && (
                            <strong className="speaker">{s.speaker}: </strong>
                          )}
                          {s.text}
                          <button
                            className="text-button bookmark"
                            aria-label={`Bookmark ${stamp(s.start)}`}
                            onClick={() =>
                              void perform(async () => markMoment(s.start))
                            }
                          >
                            ⚑
                          </button>
                        </p>
                      )}
                    </article>
                  ))}
              </div>
              {!!session?.markers?.length && (
                <div className="markers" aria-label="Bookmarked moments">
                  <strong>Markers</strong>
                  {session.markers.map((m) => (
                    <button
                      key={m.id}
                      className="timestamp"
                      onClick={() => void perform(async () => playback(m.at))}
                    >
                      ⚑ {stamp(m.at)} {m.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="button-row">
                {edit ? (
                  <>
                    <button onClick={() => void perform(saveEdit)}>
                      Save new version
                    </button>
                    <button className="secondary" onClick={() => setEdit(null)}>
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="secondary"
                      disabled={active || transcript.status !== "complete"}
                      onClick={() =>
                        setEdit(transcript.segments.map((s) => ({ ...s })))
                      }
                    >
                      Edit transcript
                    </button>
                    <button
                      className="text-button"
                      onClick={() => exportText("transcript")}
                    >
                      TXT ↓
                    </button>
                    <button
                      className="text-button"
                      onClick={() => exportText("srt")}
                    >
                      SRT ↓
                    </button>
                    <button
                      className="text-button"
                      onClick={() => exportText("vtt")}
                    >
                      VTT ↓
                    </button>
                  </>
                )}
              </div>
            </>
          )}
          {session && !session.audioDeleted && (
            <button
              className="full"
              disabled={
                busy ||
                !hasTranscriptionKey ||
                (active && !settings.progressive) ||
                session.totalSamples === 0
              }
              onClick={() => void perform(transcribe)}
            >
              Transcribe saved audio with {transcriptionInfo.label}
            </button>
          )}
          {session && !session.audioDeleted && transcripts.length > 0 && (
            <button
              className="text-button"
              disabled={busy || active}
              onClick={() => {
                if (
                  confirm(
                    `Create another transcription version? This sends the saved audio to ${transcriptionInfo.label} again and may incur charges.`,
                  )
                )
                  void perform(async () => {
                    if (!(await getKey(settings.transcriptionProvider)))
                      throw new Error(
                        `NR:Add your ${transcriptionInfo.label} key in Settings first.`,
                      );
                    await restartTranscription(session.id, await getSettings());
                    setSelectedTranscript("");
                    setEdit(null);
                    await command({ type: "RUN_JOBS" });
                    setMessage(
                      "New transcription version queued using your current model and language settings.",
                    );
                  });
              }}
            >
              Create new transcription version
            </button>
          )}
          {session && (
            <p className="hint">
              Transcription sends audio to {transcriptionInfo.label} using your
              API key. Repeated clicks reuse existing tasks. Silence may produce
              an empty transcript.
            </p>
          )}
        </>
      )}
      {view === "notes" && (
        <>
          <div className="card">
            <h2>Generate study material</h2>
            <div className="fields">
              <label>
                Format
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value as NoteFormat)}
                >
                  {[
                    "summary",
                    "detailed",
                    "concepts",
                    "takeaways",
                    "study-guide",
                    "flashcards",
                    "quiz",
                    "glossary",
                    "chapters",
                  ].map((v) => (
                    <option key={v} value={v}>
                      {v.replaceAll("-", " ")}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Language
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option>English</option>
                  <option>French</option>
                </select>
              </label>
              <label>
                Length
                <select
                  value={length}
                  onChange={(e) => setLength(e.target.value)}
                >
                  <option>short</option>
                  <option>medium</option>
                  <option>detailed</option>
                </select>
              </label>
            </div>
            <button
              className="full"
              disabled={
                busy ||
                !hasNotesKey ||
                !transcript?.segments.length ||
                transcript.status !== "complete"
              }
              onClick={() => void perform(generate)}
            >
              Generate notes
            </button>
            {hasNotesKey ? (
              <p className="hint">
                Uses your saved transcript with {notesInfo.label}. Audio is not
                sent again.
              </p>
            ) : (
              <p className="hint">
                Add a {notesInfo.label} API key in{" "}
                <button
                  className="text-button"
                  onClick={() =>
                    void perform(async () => {
                      await command({ type: "OPEN", page: "settings" });
                    })
                  }
                >
                  Settings
                </button>{" "}
                to generate notes.
                {notesInfo.keySignupUrl && (
                  <>
                    {" "}
                    Get a key at{" "}
                    <a
                      href={notesInfo.keySignupUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {notesInfo.keySignupUrl.replace("https://", "")}
                    </a>
                    .
                  </>
                )}{" "}
                Recording, import, search and exports work without one.
              </p>
            )}
          </div>
          {note ? (
            <>
              <label>
                Saved output
                <select
                  value={note.id}
                  onChange={(e) => setSelectedNotes(e.target.value)}
                >
                  {notes.map((n, i) => (
                    <option key={n.id} value={n.id}>
                      {i + 1}. {n.format} · {n.language} ·{" "}
                      {new Date(n.createdAt).toLocaleTimeString()}
                    </option>
                  ))}
                </select>
              </label>
              {note.transcriptId !== transcript?.id && (
                <div className="notice">
                  These notes use a different transcript version.
                </div>
              )}
              <article className="notes-document">
                <h2>{note.title}</h2>
                {(note.format === "flashcards" || note.format === "quiz") && (
                  <p className="hint">
                    Answers stay hidden until you reveal them in Study mode
                    below. Export Markdown or CSV for the full answer key.
                  </p>
                )}
                {note.format !== "flashcards" &&
                  note.format !== "quiz" &&
                  note.sections.map((s, i) => (
                    <section key={i}>
                      <h3>{s.heading}</h3>
                      {s.kind === "explanation" && (
                        <span className="explanation">
                          Supplementary AI explanation
                        </span>
                      )}
                      {s.kind === "lecture" && !s.sourceIds.length && (
                        <span className="explanation warn">
                          ⚠ Insufficient transcript evidence
                        </span>
                      )}
                      <p>{s.content}</p>
                      <div className="sources">
                        {s.sourceIds.map((sid) => {
                          const sourceSegment = transcripts
                            .find((t) => t.id === note.transcriptId)
                            ?.segments.find((x) => x.id === sid);
                          return sourceSegment ? (
                            <button
                              className="timestamp"
                              key={sid}
                              disabled={busy}
                              onClick={() =>
                                void perform(async () =>
                                  playback(sourceSegment.start),
                                )
                              }
                            >
                              ↗ {stamp(sourceSegment.start)}
                            </button>
                          ) : null;
                        })}
                      </div>
                    </section>
                  ))}
              </article>
              {note.warnings.map((w, i) => (
                <div key={i} className="notice">
                  {w}
                </div>
              ))}
              <AddToDocument
                key={note.id}
                notesId={note.id}
                onAdded={(id) => {
                  setDocumentId(id);
                  setView("documents");
                  setMessage(
                    "Chapter saved in your study document. Export PDF to create or update a file.",
                  );
                }}
              />
              {(note.format === "flashcards" || note.format === "quiz") && (
                <section className="card study-mode" aria-label="Study mode">
                  <h2>Study mode</h2>
                  <p className="hint">
                    {reviews.filter((r) => r.status === "known").length} known ·{" "}
                    {reviews.filter((r) => r.status === "review").length} to
                    review · {flashcardsFromNotes(note).length} cards. Progress
                    is stored only on this device.
                  </p>
                  {flashcardsFromNotes(note).map((card, i) => {
                    const key = `${i}:${card.front}`;
                    const state = reviews.find(
                      (r) => r.cardKey === key,
                    )?.status;
                    return (
                      <article className="flashcard" key={key}>
                        <strong>{card.front}</strong>
                        {state && (
                          <span className="explanation">
                            {state === "known" ? "Known" : "Needs review"}
                          </span>
                        )}
                        {revealed[key] ? (
                          <>
                            <p>{card.back}</p>
                            <div className="sources">
                              {card.sourceIds.map((sid) => {
                                const sourceSegment = transcripts
                                  .find((t) => t.id === note.transcriptId)
                                  ?.segments.find((x) => x.id === sid);
                                return sourceSegment ? (
                                  <button
                                    className="timestamp"
                                    key={sid}
                                    disabled={busy}
                                    onClick={() =>
                                      void perform(async () =>
                                        playback(sourceSegment.start),
                                      )
                                    }
                                  >
                                    Source {stamp(sourceSegment.start)}
                                  </button>
                                ) : null;
                              })}
                            </div>
                            <div className="button-row">
                              <button
                                className="secondary"
                                onClick={() =>
                                  void perform(async () =>
                                    reviewCard(key, "known"),
                                  )
                                }
                              >
                                I know this
                              </button>
                              <button
                                className="secondary"
                                onClick={() =>
                                  void perform(async () =>
                                    reviewCard(key, "review"),
                                  )
                                }
                              >
                                Review again
                              </button>
                            </div>
                          </>
                        ) : (
                          <button
                            className="secondary"
                            onClick={() =>
                              setRevealed({ ...revealed, [key]: true })
                            }
                          >
                            Reveal answer
                          </button>
                        )}
                      </article>
                    );
                  })}
                </section>
              )}
              <div className="button-row">
                <button
                  className="secondary"
                  onClick={() => exportText("notes")}
                >
                  Export Markdown ↓
                </button>
                {(note.format === "flashcards" || note.format === "quiz") && (
                  <button
                    className="secondary"
                    onClick={() => exportText("csv")}
                  >
                    Export flashcards CSV ↓
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="empty">
              <h2>No notes yet</h2>
              <p>
                Generate source-linked notes once your transcript is complete.
              </p>
            </div>
          )}
        </>
      )}
      {view === "documents" && (
        <StudyDocuments
          key={documentId ?? "documents"}
          initialId={documentId}
          onDirtyChange={setDocumentsDirty}
        />
      )}
      {view === "library" && (
        <>
          <div className="library-top">
            <h2>Saved lectures</h2>
            {!wide && (
              <button
                className="text-button"
                onClick={() =>
                  void perform(async () => {
                    await command({ type: "OPEN", page: "library" });
                  })
                }
              >
                Open full Library ↗
              </button>
            )}
          </div>
          <input
            aria-label="Search library"
            placeholder="Search titles, courses, transcripts and notes…"
            value={libQuery}
            onChange={(e) => setLibQuery(e.target.value)}
          />
          {!!courses.length && (
            <label>
              Course
              <select
                aria-label="Filter by course"
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
              >
                <option value="">All courses</option>
                {courses.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="button-row">
            <button
              className="secondary"
              disabled={busy}
              onClick={() => void perform(backupExport)}
            >
              Export full backup ↓
            </button>
            <label className="file-button">
              Import backup
              <input
                type="file"
                accept="application/json,.json"
                aria-label="Import library backup"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void perform(async () => backupImport(file));
                }}
              />
            </label>
          </div>
          {sessions
            .filter(
              (s) =>
                (!courseFilter || s.course === courseFilter) &&
                sessionMatches(s, allTranscripts, allNotes, libQuery),
            )
            .map((s) => (
              <button
                className={`lecture-card ${session?.id === s.id ? "selected" : ""}`}
                key={s.id}
                onClick={() => {
                  setSelected(s.id);
                  setLibQuery("");
                  setView("transcript");
                }}
              >
                <span className="lecture-icon">
                  {s.source === "tab"
                    ? "Tab"
                    : s.source === "microphone"
                      ? "Mic"
                      : s.source === "sample"
                        ? "Sample"
                        : "File"}
                </span>
                <span>
                  <strong>{s.title}</strong>
                  <span className="tiny muted">
                    {new Date(s.createdAt).toLocaleDateString()} ·{" "}
                    {stamp(s.totalSamples / s.sampleRate)} · {s.state}
                    {s.course ? ` · ${s.course}` : ""}
                    {s.audioDeleted ? " · no audio attached" : ""}
                  </span>
                </span>
              </button>
            ))}
          {!sessions.length && (
            <div className="empty">Your saved lectures will appear here.</div>
          )}
          {session && (
            <section className="card">
              <h2>Manage selected lecture</h2>
              <label>
                Title
                <input
                  value={session.title}
                  maxLength={200}
                  onChange={(e) =>
                    void db.sessions.update(session.id, {
                      title: e.target.value,
                    })
                  }
                />
              </label>
              <label>
                Course / group
                <input
                  value={session.course ?? ""}
                  maxLength={120}
                  placeholder="e.g. Biology 101"
                  onChange={(e) =>
                    void db.sessions.update(session.id, {
                      course: e.target.value || undefined,
                    })
                  }
                />
              </label>
              {session.url && (
                <a href={session.url} target="_blank" rel="noreferrer">
                  Open source lecture ↗
                </a>
              )}
              <div className="button-row">
                <button
                  className="secondary"
                  onClick={() => {
                    setView("transcript");
                    setQuery("");
                  }}
                >
                  View transcript
                </button>
                <button
                  className="secondary"
                  onClick={() => exportText("json")}
                >
                  Export session JSON
                </button>
              </div>
              {!session.audioDeleted && session.totalSamples > 0 && (
                <>
                  <label>
                    Audio export part (10-minute files)
                    <select
                      value={part}
                      onChange={(e) => setPart(Number(e.target.value))}
                    >
                      {Array.from(
                        {
                          length: Math.ceil(
                            session.totalSamples / session.sampleRate / 600,
                          ),
                        },
                        (_, i) => (
                          <option key={i} value={i}>
                            {stamp(i * 600)} –{" "}
                            {stamp(
                              Math.min(
                                (i + 1) * 600,
                                session.totalSamples / session.sampleRate,
                              ),
                            )}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                  <button
                    disabled={busy || active}
                    className="secondary"
                    onClick={() => void perform(exportAudio)}
                  >
                    Export selected WAV part ↓
                  </button>
                </>
              )}
              <div className="button-row">
                <button
                  className="text-button destructive"
                  disabled={busy || active || session.audioDeleted}
                  onClick={() => {
                    if (
                      confirm(
                        "Delete saved audio? Transcripts and notes will be kept.",
                      )
                    )
                      void perform(async () => {
                        await removeAudio(session.id);
                        setAudio("");
                      });
                  }}
                >
                  Delete audio only
                </button>
                <button
                  className="text-button destructive"
                  disabled={busy || active}
                  onClick={() => {
                    if (
                      confirm(
                        "Permanently delete this lecture, audio, transcripts, and notes?",
                      )
                    )
                      void perform(async () => {
                        await removeSession(session.id);
                        setSelected("");
                      });
                  }}
                >
                  Delete lecture
                </button>
              </div>
              <button
                className="text-button"
                onClick={() =>
                  void perform(async () => {
                    const ids = await db.jobs
                      .where("sessionId")
                      .equals(session.id)
                      .primaryKeys();
                    const usage = await db.usage
                      .where("jobId")
                      .anyOf(ids)
                      .toArray();
                    download(
                      new Blob(
                        [
                          JSON.stringify(
                            {
                              usage,
                              jobs: jobs.map((j) => ({
                                kind: j.kind,
                                status: j.status,
                                attempts: j.attempts,
                              })),
                            },
                            null,
                            2,
                          ),
                        ],
                        { type: "application/json" },
                      ),
                      "NoteRelay-usage.json",
                    );
                  })
                }
              >
                Export usage measurements ↓
              </button>
            </section>
          )}
        </>
      )}
      <footer>
        Saved on your device <span>·</span> Review AI notes against the source
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
