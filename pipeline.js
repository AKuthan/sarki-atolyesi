// The song steps, shared by the command line (make-song.js) and the web UI (server.js).
// Every song lives in its own folder with these parts:
//   original.mp3         the composed song
//   instrumental.*       music only
//   vocals-original.*    the generated singer
//   vocals-mine.mp3      the same singing in your cloned voice
//   song.mp3             your vocals mixed over the instrumental
import { spawnSync } from "node:child_process";
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import AdmZip from "adm-zip";
import { client, toBuffer } from "./elevenlabs.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const voiceFile = path.join(root, "voice.json");

export const DEFAULT_MIX = { instrumentDb: -6, vocalDb: 4 };

export function currentVoiceId() {
  if (!existsSync(voiceFile)) return null;
  return JSON.parse(readFileSync(voiceFile, "utf8")).voiceId ?? null;
}

// Finds a part by its base name, whatever its extension.
export function findPart(dir, base) {
  if (!existsSync(dir)) return null;
  const name = readdirSync(dir).find((entry) => path.parse(entry).name === base);
  return name ? path.join(dir, name) : null;
}

// Steps 1 and 2: compose the song, then split it into vocals and instrumental.
export async function composeAndSplit(dir, request, onStep = () => {}) {
  onStep("1/4 Composing the song...");
  const song = await client.music.compose(request);
  writeFileSync(path.join(dir, "original.mp3"), await toBuffer(song));

  onStep("2/4 Separating vocals from the instrumental...");
  const stems = await toBuffer(
    await client.music.separateStems({
      file: createReadStream(path.join(dir, "original.mp3")),
      stemVariationId: "two_stems_v1",
    }),
  );
  let vocals = false;
  let instrumental = false;
  for (const entry of new AdmZip(stems).getEntries()) {
    if (entry.isDirectory) continue;
    const ext = path.extname(entry.entryName) || ".mp3";
    const isVocals = /vocal/i.test(entry.entryName);
    writeFileSync(path.join(dir, (isVocals ? "vocals-original" : "instrumental") + ext), entry.getData());
    if (isVocals) vocals = true;
    else instrumental = true;
  }
  if (!vocals || !instrumental) {
    throw new Error("Stem separation did not return both a vocals and an instrumental track.");
  }
}

// Step 3: convert the generated singer to your cloned voice (singing mode keeps the melody).
export async function convertVocals(dir, onStep = () => {}) {
  const voiceId = currentVoiceId();
  if (!voiceId) throw new Error("No voice.json yet. Run first: node clone-voice.js <your recording>");
  const vocals = findPart(dir, "vocals-original");
  if (!vocals) throw new Error("This song has no vocals-original part to convert.");

  onStep("3/4 Converting the vocals to your voice...");
  const mine = await client.speechToSpeech.convert(voiceId, {
    audio: createReadStream(vocals),
    modelId: "eleven_voice_changer_v2",
    voiceChangerMode: "singing",
    outputFormat: "mp3_44100_128",
  });
  writeFileSync(path.join(dir, "vocals-mine.mp3"), await toBuffer(mine));
}

// Step 4: mix your vocals over the instrumental. Free and fast: no API call.
export function mix(dir, { instrumentDb, vocalDb } = DEFAULT_MIX, onStep = () => {}) {
  const instrumental = findPart(dir, "instrumental");
  const vocals = findPart(dir, "vocals-mine");
  if (!instrumental || !vocals) throw new Error("This song is missing the parts needed to mix.");

  onStep("4/4 Mixing...");
  const result = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-i", instrumental,
      "-i", vocals,
      // The limiter prevents clipping when the two tracks add up.
      "-filter_complex",
      `[0:a]volume=${Number(instrumentDb)}dB[i];[1:a]volume=${Number(vocalDb)}dB[v];[i][v]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95`,
      "-b:a", "192k",
      path.join(dir, "song.mp3"),
    ],
    { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" },
  );
  if (result.error) throw new Error(`Could not run ffmpeg: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`ffmpeg failed:\n${result.stderr}`);
}
