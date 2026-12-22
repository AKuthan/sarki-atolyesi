// Step 2: make a song and put your cloned voice on the vocals.
// Usage: node make-song.js "<what the song should be>" [seconds]
//    or: node make-song.js song.json   (your own lyrics, section by section)
//    or: node make-song.js --revoice   (same song again with the current voice)
//
// The result is output/song.mp3. The steps themselves are in pipeline.js.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { composeAndSplit, convertVocals, currentVoiceId, findPart, mix } from "./pipeline.js";

const input = process.argv[2];
const seconds = Number(process.argv[3] ?? 60);
// A .json argument is a song file with your own lyrics (see song.example.json);
// anything else is a prompt and ElevenLabs writes the lyrics itself.
const usePlan = input?.toLowerCase().endsWith(".json");
// --revoice reuses the last song in output/ and only redoes the voice and mix.
const revoice = input === "--revoice";
let request;
if (revoice) {
  request = null;
} else if (usePlan && existsSync(input)) {
  const compositionPlan = JSON.parse(readFileSync(input, "utf8"));
  const total = compositionPlan.chunks.reduce((sum, chunk) => sum + chunk.durationMs, 0);
  if (total > 300000) {
    console.error("The song file is longer than 5 minutes in total; shorten the sections.");
    process.exit(1);
  }
  request = { compositionPlan, modelId: "music_v2_5" };
} else if (input && !usePlan && Number.isFinite(seconds) && seconds >= 3 && seconds <= 300) {
  // The voice changer takes at most 5 minutes of audio per request.
  request = { prompt: input, musicLengthMs: Math.round(seconds * 1000), modelId: "music_v2_5" };
} else {
  console.error('Usage: node make-song.js "<what the song should be>" [seconds, 3-300]');
  console.error("   or: node make-song.js song.json");
  console.error("   or: node make-song.js --revoice");
  process.exit(1);
}
if (!currentVoiceId()) {
  console.error("No voice.json yet. Run first: node clone-voice.js <your recording>");
  process.exit(1);
}

const out = "output";
mkdirSync(out, { recursive: true });

try {
  if (revoice) {
    if (!findPart(out, "vocals-original") || !findPart(out, "instrumental")) {
      throw new Error("No earlier song in output/ to revoice.");
    }
  } else {
    await composeAndSplit(out, request, console.log);
  }
  await convertVocals(out, console.log);
  mix(out, undefined, console.log);
  console.log(`Done: ${path.join(out, "song.mp3")}`);
} catch (err) {
  console.error("Song generation failed:", err);
  process.exit(1);
}
