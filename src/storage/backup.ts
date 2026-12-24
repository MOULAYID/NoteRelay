import { id, type Session, type Transcript, type Notes } from "../domain/types";
import type { StudyDocument } from "../documents/model";
import { db } from "./db";

/**
 * Versioned full-library backup (.noterelay-backup.json).
 * Includes audio (base64 PCM), transcripts, notes, markers, courses,
 * study documents and review state. Never includes API keys, jobs or
 * usage. Import always creates fresh IDs, so restoring can never
 * overwrite an existing lecture.
 */
export interface LibraryBackup {
  kind: "noterelay-library";
  version: 1;
  exportedAt: string;
  sessions: Session[];
  blocks: Array<{
    sessionId: string;
    seq: number;
    start: number;
    end: number;
    pcmBase64: string;
  }>;
  transcripts: Transcript[];
  notes: Notes[];
  studyDocuments: StudyDocument[];
  reviews: Array<{
    notesId: string;
    cardKey: string;
    status: "known" | "review";
    updatedAt: number;
  }>;
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192)
    s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}

function fromBase64(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function exportLibraryBackup(): Promise<LibraryBackup> {
  const [sessions, blocks, transcripts, notes, studyDocuments, reviews] =
    await Promise.all([
      db.sessions.toArray(),
      db.blocks.toArray(),
      db.transcripts.toArray(),
      db.notes.toArray(),
      db.studyDocuments.toArray(),
      db.reviews.toArray(),
    ]);
  return {
    kind: "noterelay-library",
    version: 1,
    exportedAt: new Date().toISOString(),
    // A backup of a live recording would be inconsistent; mark it honestly.
    sessions: sessions.map((s) =>
      ["recording", "paused", "starting"].includes(s.state)
        ? { ...s, state: "interrupted" as const }
        : s,
    ),
    blocks: blocks.map((b) => ({
      sessionId: b.sessionId,
      seq: b.seq,
      start: b.start,
      end: b.end,
      pcmBase64: toBase64(b.pcm),
    })),
    transcripts,
    notes,
    studyDocuments,
    reviews: reviews.map(({ notesId, cardKey, status, updatedAt }) => ({
      notesId,
      cardKey,
      status,
      updatedAt,
    })),
  };
}

export function parseLibraryBackup(raw: unknown): LibraryBackup {
  const b = raw as Partial<LibraryBackup>;
  if (
    !b ||
    b.kind !== "noterelay-library" ||
    b.version !== 1 ||
    !Array.isArray(b.sessions) ||
    !Array.isArray(b.blocks) ||
    !Array.isArray(b.transcripts) ||
    !Array.isArray(b.notes)
  )
    throw new Error(
      "NR:That is not a NoteRelay library backup (version 1). Study-document backups are imported from Documents instead.",
    );
  for (const s of b.sessions)
    if (!s.id || typeof s.title !== "string" || !(s.sampleRate > 0))
      throw new Error("NR:Backup contains an invalid lecture record.");
  for (const block of b.blocks)
    if (
      typeof block.pcmBase64 !== "string" ||
      block.end <= block.start ||
      block.pcmBase64.length > 4_000_000
    )
      throw new Error("NR:Backup contains an invalid audio block.");
  return {
    ...(b as LibraryBackup),
    studyDocuments: Array.isArray(b.studyDocuments) ? b.studyDocuments : [],
    reviews: Array.isArray(b.reviews) ? b.reviews : [],
  };
}

export async function importLibraryBackup(
  backup: LibraryBackup,
): Promise<{ sessions: number; documents: number }> {
  const sessionIds = new Map(backup.sessions.map((s) => [s.id, id()]));
  const transcriptIds = new Map(backup.transcripts.map((t) => [t.id, id()]));
  const notesIds = new Map(backup.notes.map((n) => [n.id, id()]));
  const remap = (map: Map<string, string>, value: string) =>
    map.get(value) ?? value;

  await db.transaction(
    "rw",
    [
      db.sessions,
      db.blocks,
      db.transcripts,
      db.notes,
      db.studyDocuments,
      db.reviews,
    ],
    async () => {
      for (const s of backup.sessions)
        await db.sessions.add({
          ...s,
          id: sessionIds.get(s.id)!,
          state: ["recording", "paused", "starting"].includes(s.state)
            ? "interrupted"
            : s.state,
          activeTranscriptId: s.activeTranscriptId
            ? transcriptIds.get(s.activeTranscriptId)
            : undefined,
          updatedAt: Date.now(),
        });
      for (const b of backup.blocks) {
        const sessionId = sessionIds.get(b.sessionId);
        if (!sessionId) continue;
        const pcm = fromBase64(b.pcmBase64);
        if (pcm.byteLength !== (b.end - b.start) * 2)
          throw new Error("NR:Backup audio block size does not match.");
        await db.blocks.add({
          id: `${sessionId}:${b.seq}`,
          sessionId,
          seq: b.seq,
          start: b.start,
          end: b.end,
          pcm,
        });
      }
      for (const t of backup.transcripts)
        await db.transcripts.add({
          ...t,
          id: transcriptIds.get(t.id)!,
          sessionId: remap(sessionIds, t.sessionId),
          parentId: t.parentId ? transcriptIds.get(t.parentId) : undefined,
        });
      for (const n of backup.notes)
        await db.notes.add({
          ...n,
          id: notesIds.get(n.id)!,
          sessionId: remap(sessionIds, n.sessionId),
          transcriptId: remap(transcriptIds, n.transcriptId),
        });
      for (const doc of backup.studyDocuments)
        await db.studyDocuments.add({
          ...doc,
          id: id(),
          importedFromId: doc.id,
          updatedAt: Date.now(),
          chapters: doc.chapters.map((chapter) => ({
            ...chapter,
            id: id(),
            source: {
              ...chapter.source,
              sessionId: remap(sessionIds, chapter.source.sessionId),
            },
            notes: {
              ...chapter.notes,
              id: remap(notesIds, chapter.notes.id),
              sessionId: remap(sessionIds, chapter.notes.sessionId),
              transcriptId: remap(transcriptIds, chapter.notes.transcriptId),
            },
          })),
        });
      for (const r of backup.reviews) {
        const notesId = notesIds.get(r.notesId);
        if (notesId)
          await db.reviews.put({ ...r, id: `${notesId}:${r.cardKey}`, notesId });
      }
    },
  );
  return {
    sessions: backup.sessions.length,
    documents: backup.studyDocuments.length,
  };
}
