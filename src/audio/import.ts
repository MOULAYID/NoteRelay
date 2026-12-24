import { floatToPCM } from "./pcm";
import { assertSupportedAudio } from "../domain/study";
import { id, type Session } from "../domain/types";
import { db } from "../storage/db";

export const IMPORT_SAMPLE_RATE = 16000;

/**
 * Decode a user-chosen audio file, downmix/resample to 16 kHz mono (the
 * same format capture stores), and save it progressively in 1-second PCM
 * blocks. The session starts as "interrupted" so a browser close mid-import
 * leaves a recoverable partial lecture instead of corrupt state; it becomes
 * "stopped" only when every block is committed.
 */
export async function importAudioFile(
  file: File,
  onProgress?: (fraction: number) => void,
): Promise<Session> {
  assertSupportedAudio(file);
  if (navigator.storage?.estimate) {
    const { quota = 0, usage = 0 } = await navigator.storage.estimate();
    // Stored PCM is ~32 KB/s; require headroom before decoding a long file.
    if (quota && quota - usage < 64 * 1024 * 1024)
      throw new Error(
        "NR:Local storage is nearly full. Export a backup or delete recordings, then import again.",
      );
  }
  let decoded: AudioBuffer;
  try {
    const ctx = new OfflineAudioContext(1, 1, IMPORT_SAMPLE_RATE);
    decoded = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error(
      "NR:Chrome could not decode that file. Try WAV, MP3, M4A, OGG or FLAC exported from the original app.",
    );
  }
  if (!decoded.duration || !decoded.length)
    throw new Error("NR:That file contains no audible samples.");

  // Resample + downmix through an offline graph.
  const frames = Math.ceil(decoded.duration * IMPORT_SAMPLE_RATE);
  const offline = new OfflineAudioContext(1, frames, IMPORT_SAMPLE_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start();
  const rendered = await offline.startRendering();
  const mono = rendered.getChannelData(0);

  const now = Date.now();
  const session: Session = {
    id: id(),
    title: file.name.replace(/\.[^.]+$/, "").slice(0, 200) || "Imported lecture",
    source: "import",
    createdAt: now,
    updatedAt: now,
    state: "interrupted",
    sampleRate: IMPORT_SAMPLE_RATE,
    totalSamples: 0,
    blocks: 0,
    progressive: false,
    markers: [],
    error: "Import in progress — committed audio is recoverable.",
  };
  await db.sessions.add(session);
  try {
    const blockSize = IMPORT_SAMPLE_RATE;
    const totalBlocks = Math.ceil(mono.length / blockSize);
    for (let seq = 0; seq < totalBlocks; seq++) {
      const start = seq * blockSize;
      const end = Math.min(mono.length, start + blockSize);
      await db.transaction("rw", db.blocks, db.sessions, async () => {
        await db.blocks.add({
          id: `${session.id}:${seq}`,
          sessionId: session.id,
          seq,
          start,
          end,
          pcm: floatToPCM(mono.subarray(start, end)),
        });
        await db.sessions.update(session.id, {
          blocks: seq + 1,
          totalSamples: end,
          updatedAt: Date.now(),
        });
      });
      onProgress?.((seq + 1) / totalBlocks);
    }
    await db.sessions.update(session.id, {
      state: "stopped",
      error: undefined,
      updatedAt: Date.now(),
    });
  } catch (error) {
    await db.sessions.update(session.id, {
      error:
        "Import was interrupted. The committed portion is saved and playable.",
      updatedAt: Date.now(),
    });
    throw error;
  }
  return (await db.sessions.get(session.id)) ?? session;
}
