// Step 1: clone your voice from one or more recordings of yourself.
// Usage: node clone-voice.js <recording1> [recording2 ...]
// Saves the new voice ID to voice.json, which make-song.js reads.
import { createReadStream, existsSync, writeFileSync } from "node:fs";
import { client } from "./elevenlabs.js";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: node clone-voice.js <recording1> [recording2 ...]");
  process.exit(1);
}
for (const file of files) {
  if (!existsSync(file)) {
    console.error(`File not found: ${file}`);
    process.exit(1);
  }
}

try {
  const voice = await client.voices.ivc.create({
    name: "My voice",
    files: files.map((file) => createReadStream(file)),
    removeBackgroundNoise: true,
  });
  writeFileSync("voice.json", JSON.stringify({ voiceId: voice.voiceId }, null, 2));
  console.log(`Voice cloned. ID ${voice.voiceId} saved to voice.json`);
} catch (err) {
  console.error("Voice cloning failed:", err);
  process.exit(1);
}
