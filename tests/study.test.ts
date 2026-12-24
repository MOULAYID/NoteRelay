import { describe, expect, it } from "vitest";
import {
  addMarker,
  assertSupportedAudio,
  flashcardsToCSV,
  notesToMarkdown,
  sampleLecture,
  sessionMatches,
  subtitleTime,
  transcriptToSRT,
  transcriptToVTT,
} from "../src/domain/study";
import { db } from "../src/storage/db";
import {
  exportLibraryBackup,
  importLibraryBackup,
  parseLibraryBackup,
} from "../src/storage/backup";
import { floatToPCM } from "../src/audio/pcm";

describe("subtitle and study exports", () => {
  const { session, transcript, notes } = sampleLecture(1000);
  it("formats SRT/VTT with speakers and millisecond times", () => {
    expect(subtitleTime(3661.5, true)).toBe("01:01:01,500");
    expect(transcriptToSRT(transcript.segments)).toContain(
      "00:00:00,000 --> 00:00:08,000\nProfessor: Welcome.",
    );
    expect(transcriptToVTT(transcript.segments)).toMatch(/^WEBVTT\n\n/);
    expect(transcriptToVTT(transcript.segments)).toContain("la récupération active");
  });
  it("exports flashcards CSV with source timestamps and escaped cells", () => {
    const csv = flashcardsToCSV(notes[0], transcript);
    expect(csv).toContain("front,back,source_timestamps,kind");
    expect(csv).toContain('"What is the testing effect?"');
    expect(csv).toContain("00:08");
  });
  it("marks unsupported claims in Markdown instead of hiding them", () => {
    const md = notesToMarkdown(
      {
        ...notes[1],
        sections: [
          { heading: "Claim", content: "Unsupported.", sourceIds: [], kind: "lecture" },
        ],
      },
      transcript,
    );
    expect(md).toContain("Insufficient transcript evidence");
    expect(session.title).toContain("Sample lecture");
  });
});

describe("library search, markers and import validation", () => {
  const { session, transcript, notes } = sampleLecture(2000);
  it("searches accent-insensitively across transcript and course", () => {
    expect(sessionMatches(session, [transcript], notes, "recuperation")).toBe(true);
    expect(sessionMatches(session, [transcript], notes, "sample course")).toBe(true);
    expect(sessionMatches(session, [transcript], notes, "photosynthesis")).toBe(false);
  });
  it("keeps markers sorted", () => {
    const markers = addMarker(session, 3);
    expect(markers.map((m) => m.at)).toEqual([3, 8, 41]);
  });
  it("rejects empty, oversized and unsupported imports", () => {
    expect(() =>
      assertSupportedAudio({ name: "x.txt", type: "text/plain", size: 10 }),
    ).toThrow(/Unsupported/);
    expect(() =>
      assertSupportedAudio({ name: "x.mp3", type: "audio/mpeg", size: 0 }),
    ).toThrow(/empty/);
    expect(() =>
      assertSupportedAudio({ name: "lecture.m4a", type: "audio/mp4", size: 10 }),
    ).not.toThrow();
  });
});

describe("full library backup round-trip", () => {
  it("exports audio+notes and re-imports as fresh copies without overwriting", async () => {
    await db.delete();
    await db.open();
    const { session, transcript, notes } = sampleLecture(3000);
    const withAudio = { ...session, audioDeleted: false, blocks: 1, totalSamples: 4 };
    await db.sessions.add(withAudio);
    await db.blocks.add({
      id: `${session.id}:0`,
      sessionId: session.id,
      seq: 0,
      start: 0,
      end: 4,
      pcm: floatToPCM(new Float32Array([0, 0.5, -0.5, 1])),
    });
    await db.transcripts.add(transcript);
    await db.notes.bulkAdd(notes);

    const backup = parseLibraryBackup(
      JSON.parse(JSON.stringify(await exportLibraryBackup())),
    );
    expect(backup.sessions).toHaveLength(1);
    expect(JSON.stringify(backup)).not.toContain("apiKey");

    const result = await importLibraryBackup(backup);
    expect(result.sessions).toBe(1);
    const sessions = await db.sessions.toArray();
    expect(sessions).toHaveLength(2);
    expect(new Set(sessions.map((s) => s.id)).size).toBe(2);
    const imported = sessions.find((s) => s.id !== session.id)!;
    expect(imported.markers).toHaveLength(2);
    expect(await db.blocks.where("sessionId").equals(imported.id).count()).toBe(1);
    const importedNotes = await db.notes
      .where("sessionId")
      .equals(imported.id)
      .toArray();
    expect(importedNotes).toHaveLength(2);
    // Source segment citations still resolve inside the imported transcript.
    const importedTranscript = await db.transcripts
      .where("sessionId")
      .equals(imported.id)
      .first();
    const segmentIds = new Set(importedTranscript!.segments.map((s) => s.id));
    for (const note of importedNotes)
      for (const section of note.sections)
        for (const sid of section.sourceIds) expect(segmentIds.has(sid)).toBe(true);
  });
  it("rejects foreign JSON as a library backup", () => {
    expect(() => parseLibraryBackup({ kind: "other", version: 1 })).toThrow(
      /not a NoteRelay library backup/,
    );
  });
});
