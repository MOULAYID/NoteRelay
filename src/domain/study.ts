import {
  id,
  stamp,
  type Marker,
  type Notes,
  type Segment,
  type Session,
  type Transcript,
} from "./types";

/** Pure, testable product logic shared by the side panel and workspace. */

export function subtitleTime(seconds: number, comma = false): string {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const milli = ms % 1000;
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}${comma ? "," : "."}${pad(milli, 3)}`;
}

const cueText = (s: Segment) =>
  `${s.speaker ? `${s.speaker}: ` : ""}${s.text.trim()}`;

export function transcriptToSRT(segments: Segment[]): string {
  return (
    segments
      .filter((s) => s.text.trim())
      .map(
        (s, i) =>
          `${i + 1}\n${subtitleTime(s.start, true)} --> ${subtitleTime(Math.max(s.end, s.start + 0.1), true)}\n${cueText(s)}`,
      )
      .join("\n\n") + "\n"
  );
}

export function transcriptToVTT(segments: Segment[]): string {
  return (
    "WEBVTT\n\n" +
    segments
      .filter((s) => s.text.trim())
      .map(
        (s) =>
          `${subtitleTime(s.start)} --> ${subtitleTime(Math.max(s.end, s.start + 0.1))}\n${cueText(s)}`,
      )
      .join("\n\n") +
    "\n"
  );
}

export function transcriptToText(
  session: Pick<Session, "title">,
  transcript: Transcript,
): string {
  return (
    `${session.title}\n\n` +
    transcript.segments
      .map((s) => `[${stamp(s.start)}] ${cueText(s)}`)
      .join("\n\n") +
    "\n"
  );
}

const csvCell = (value: string) => `"${value.replaceAll('"', '""')}"`;

export interface Flashcard {
  front: string;
  back: string;
  sourceIds: string[];
  kind: "lecture" | "explanation";
}

export function flashcardsFromNotes(note: Notes): Flashcard[] {
  return note.sections.map((s) => ({
    front: s.heading,
    back: s.content,
    sourceIds: s.sourceIds,
    kind: s.kind,
  }));
}

export function flashcardsToCSV(
  note: Notes,
  transcript?: Transcript,
): string {
  const byId = new Map(transcript?.segments.map((s) => [s.id, s]));
  const rows = flashcardsFromNotes(note).map((card) => {
    const times = card.sourceIds
      .map((sid) => byId.get(sid))
      .filter(Boolean)
      .map((s) => stamp(s!.start))
      .join(" ");
    return [card.front, card.back, times, card.kind]
      .map(csvCell)
      .join(",");
  });
  return ["front,back,source_timestamps,kind", ...rows].join("\n") + "\n";
}

export function notesToMarkdown(
  note: Notes,
  transcript?: Transcript,
): string {
  const byId = new Map(transcript?.segments.map((s) => [s.id, s]));
  const sections = note.sections.map((s) => {
    const sources = s.sourceIds
      .map((sid) => {
        const seg = byId.get(sid);
        return seg ? `[${stamp(seg.start)}]` : `[missing source: ${sid}]`;
      })
      .join(", ");
    const evidence =
      s.kind === "explanation"
        ? "Supplementary explanation — not a lecture claim."
        : sources
          ? `Sources: ${sources}`
          : "⚠ Insufficient transcript evidence for this section.";
    return `## ${s.heading}\n\n${s.content}\n\n${evidence}`;
  });
  const warnings = note.warnings.length
    ? `\n\n> ${note.warnings.join("\n> ")}`
    : "";
  return `# ${note.title}\n\n${sections.join("\n\n")}${warnings}\n`;
}

const normalize = (value: string) =>
  value
    .toLocaleLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

/** Accent-insensitive search across title, course, transcript and notes. */
export function sessionMatches(
  session: Session,
  transcripts: Transcript[],
  notes: Notes[],
  query: string,
): boolean {
  const q = normalize(query.trim());
  if (!q) return true;
  const haystack = [
    session.title,
    session.course ?? "",
    session.source,
    ...transcripts
      .filter((t) => t.sessionId === session.id)
      .flatMap((t) => t.segments.map((s) => `${s.speaker ?? ""} ${s.text}`)),
    ...notes
      .filter((n) => n.sessionId === session.id)
      .flatMap((n) => [
        n.title,
        ...n.sections.flatMap((s) => [s.heading, s.content]),
      ]),
  ];
  return q
    .split(/\s+/)
    .every((word) => haystack.some((h) => normalize(h).includes(word)));
}

export function addMarker(
  session: Session,
  at: number,
  label = "",
): Marker[] {
  const marker: Marker = {
    id: id(),
    at: Math.max(0, at),
    label: label.trim() || `Marker ${stamp(at)}`,
    createdAt: Date.now(),
  };
  return [...(session.markers ?? []), marker].sort((a, b) => a.at - b.at);
}

export const SUPPORTED_AUDIO =
  /\.(wav|mp3|m4a|aac|ogg|oga|opus|webm|flac)$/i;

export function assertSupportedAudio(file: {
  name: string;
  type: string;
  size: number;
}): void {
  if (!file.size) throw new Error("NR:That audio file is empty.");
  if (file.size > 500 * 1024 * 1024)
    throw new Error(
      "NR:That file is over 500 MB. Split it before importing so local storage stays safe.",
    );
  if (
    !SUPPORTED_AUDIO.test(file.name) &&
    !file.type.startsWith("audio/") &&
    file.type !== "video/webm"
  )
    throw new Error(
      "NR:Unsupported file. Import WAV, MP3, M4A, AAC, OGG, Opus, WebM or FLAC audio.",
    );
}

/**
 * Clearly labelled sample with original, consented-for-this-product material.
 * It has no recording; transcript + study material demonstrate the loop.
 */
export function sampleLecture(now = Date.now()): {
  session: Session;
  transcript: Transcript;
  notes: Notes[];
} {
  const sessionId = id();
  const transcriptId = id();
  const lines: Array<[number, number, string, string]> = [
    [0, 8, "Professor", "Welcome. Today we ask a simple question: why does spaced repetition work?"],
    [8, 18, "Professor", "When you recall an idea after a delay, the memory becomes easier to retrieve later. This is the testing effect."],
    [18, 29, "Student", "So rereading my notes is less effective than trying to answer questions?"],
    [29, 41, "Professor", "Exactly. Rereading feels fluent, but retrieval practice reveals gaps. In French we might call this la récupération active."],
    [41, 54, "Professor", "A practical cycle is: study, close the notes, recall, check the source, then schedule the next review."],
    [54, 66, "Professor", "NoteRelay keeps each flashcard linked to the timestamp that supports it, so you can verify the answer."],
  ];
  const segments: Segment[] = lines.map(([start, end, speaker, text]) => ({
    id: id(),
    start,
    end,
    speaker,
    text,
    approximate: false,
  }));
  const session: Session = {
    id: sessionId,
    title: "Sample lecture — Why spaced repetition works",
    source: "sample",
    createdAt: now,
    updatedAt: now,
    state: "stopped",
    sampleRate: 16000,
    totalSamples: 66 * 16000,
    blocks: 0,
    audioDeleted: true,
    progressive: false,
    activeTranscriptId: transcriptId,
    course: "Sample course",
    markers: [
      { id: id(), at: 8, label: "Testing effect", createdAt: now },
      { id: id(), at: 41, label: "Practical cycle", createdAt: now },
    ],
  };
  const transcript: Transcript = {
    id: transcriptId,
    sessionId,
    createdAt: now,
    model: "sample",
    language: "English and French",
    segments,
    status: "complete",
    revision: 1,
  };
  const base = {
    sessionId,
    transcriptId,
    createdAt: now,
    language: "English",
    model: "sample",
    promptVersion: "sample-v1",
    warnings: ["Sample material written for NoteRelay. No recording is attached."],
  };
  const notes: Notes[] = [
    {
      ...base,
      id: id(),
      format: "flashcards",
      title: "Sample flashcards",
      sections: [
        {
          heading: "What is the testing effect?",
          content:
            "Recalling an idea after a delay makes it easier to retrieve later.",
          sourceIds: [segments[1].id],
          kind: "lecture",
        },
        {
          heading: "Why is rereading misleading?",
          content:
            "It feels fluent, while retrieval practice reveals gaps in understanding.",
          sourceIds: [segments[3].id],
          kind: "lecture",
        },
        {
          heading: "What is the practical review cycle?",
          content:
            "Study, close the notes, recall, check the source, then schedule the next review.",
          sourceIds: [segments[4].id],
          kind: "lecture",
        },
      ],
    },
    {
      ...base,
      id: id(),
      format: "summary",
      title: "Sample summary",
      sections: [
        {
          heading: "Retrieval beats rereading",
          content:
            "Delayed recall strengthens later retrieval, and checking the cited source keeps the review honest.",
          sourceIds: [segments[1].id, segments[5].id],
          kind: "lecture",
        },
      ],
    },
  ];
  return { session, transcript, notes };
}
