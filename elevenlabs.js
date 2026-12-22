// Loads .env into the process environment first, then creates the client.
// The SDK reads ELEVENLABS_API_KEY from the environment by itself.
import "dotenv/config";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";

export const client = new ElevenLabsClient();

// Collects an audio response (web or Node stream) into one Buffer.
export async function toBuffer(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}
