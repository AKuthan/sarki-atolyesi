// The web UI for the song tool. Start it from this folder with: node server.js
// Then open http://localhost:4310
//
// It listens on this computer only. The API key stays here on the server side;
// the page never sees it.
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { composeAndSplit, convertVocals, currentVoiceId, DEFAULT_MIX, findPart, mix } from "./pipeline.js";

const PORT = 4310;
const root = path.dirname(fileURLToPath(import.meta.url));
const songsDir = path.join(root, "songs");
mkdirSync(songsDir, { recursive: true });

// ---------- Songs on disk ----------

const ID = /^[a-z0-9][a-z0-9-]{0,80}$/;
const songDir = (id) => path.join(songsDir, id);
const metaPath = (id) => path.join(songDir(id), "meta.json");
const readMeta = (id) => JSON.parse(readFileSync(metaPath(id), "utf8"));
const writeMeta = (meta) => writeFileSync(metaPath(meta.id), JSON.stringify(meta, null, 2));

function listSongs() {
  return readdirSync(songsDir)
    .filter((id) => ID.test(id) && existsSync(metaPath(id)) && existsSync(path.join(songDir(id), "song.mp3")))
    .map((id) => {
      const meta = readMeta(id);
      return {
        id,
        title: meta.title,
        createdAt: meta.createdAt,
        updatedAt: statSync(path.join(songDir(id), "song.mp3")).mtimeMs,
        mix: meta.mix ?? DEFAULT_MIX,
        form: meta.form ?? null,
        // Without your converted vocals the balance cannot change until the voice is redone.
        canMix: Boolean(findPart(songDir(id), "vocals-mine")),
        canRevoice: Boolean(findPart(songDir(id), "vocals-original")),
      };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

function newId(title) {
  const slug = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${slug || "sarki"}-${Date.now().toString(36)}`;
}

// ---------- Turning the form into a composition plan ----------

const SECTION = {
  intro: { label: "Intro", style: "intro" },
  verse: { label: "Verse", style: "verse" },
  chorus: { label: "Chorus", style: "catchy singalong chorus" },
  bridge: { label: "Bridge", style: "lighter breakdown" },
  outro: { label: "Outro", style: "outro" },
};
// Keeps the generated singer in a range a cloned speaking voice can follow.
const LOW_POSITIVE = ["clean smooth vocals", "low comfortable register"];
const LOW_NEGATIVE = [
  "falsetto", "high notes", "belting", "screaming", "long sustained notes",
  "growl", "raspy", "throaty", "vocal fry", "gritty vocals",
];
const splitStyles = (text) =>
  String(text ?? "").split(",").map((style) => style.trim()).filter(Boolean).slice(0, 20);

function buildPlan(form) {
  const sections = Array.isArray(form.sections) ? form.sections : [];
  if (sections.length < 1 || sections.length > 30) throw new Error("Şarkıda 1 ile 30 arası bölüm olmalı.");
  const styles = splitStyles(form.style);
  if (styles.length === 0) throw new Error("Tarz boş olamaz.");
  const avoid = splitStyles(form.avoid);
  const low = form.lowRegister !== false;

  let verse = 0;
  let total = 0;
  const chunks = sections.map((section, index) => {
    const kind = SECTION[section.type];
    if (!kind) throw new Error(`Bilinmeyen bölüm türü: ${section.type}`);
    const seconds = Number(section.seconds);
    if (!Number.isFinite(seconds) || seconds < 3 || seconds > 120) {
      throw new Error("Her bölüm 3 ile 120 saniye arasında olmalı.");
    }
    const lines = String(section.text ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length > 29 || lines.some((line) => line.length > 200)) {
      throw new Error("Bir bölümde en çok 29 satır, satır başına en çok 200 karakter olabilir.");
    }
    total += seconds;
    const label = section.type === "verse" ? `Verse ${++verse}` : kind.label;
    return {
      text: [`[${label}]`, ...lines].join("\n"),
      durationMs: Math.round(seconds * 1000),
      // The first chunk sets the overall tone, so it carries the full style list.
      positiveStyles: [...(index === 0 ? styles : [kind.style]), ...(low ? LOW_POSITIVE : [])],
      negativeStyles: [...avoid, ...(low ? LOW_NEGATIVE : [])],
      contextAdherence: "high",
    };
  });
  // The voice changer takes at most 5 minutes of audio per request.
  if (total > 300) throw new Error("Şarkı toplam 5 dakikayı geçemez.");
  return { chunks };
}

// ---------- Job queue: one job at a time ----------

const jobs = [];
let pumping = false;

function describe(err) {
  const detail = err?.body?.detail;
  return detail?.message ?? (typeof detail === "string" ? detail : null) ?? err?.message ?? String(err);
}

function addJob(title, run) {
  const job = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title, status: "queued", step: "Sırada", error: null };
  jobs.push({ ...job, run });
  pump();
  return job.id;
}

async function pump() {
  if (pumping) return;
  pumping = true;
  let job;
  while ((job = jobs.find((candidate) => candidate.status === "queued"))) {
    job.status = "running";
    try {
      await job.run((step) => { job.step = step; });
      job.status = "done";
      job.step = "Bitti";
    } catch (err) {
      job.status = "error";
      job.error = describe(err);
      console.error(`Job failed (${job.title}):`, err);
    }
  }
  pumping = false;
}

const STEP_TR = {
  "1/4": "1/4 Şarkı besteleniyor",
  "2/4": "2/4 Vokal ve müzik ayrılıyor",
  "3/4": "3/4 Vokal senin sesine çevriliyor",
  "4/4": "4/4 Karıştırılıyor",
};
const translate = (onStep) => (step) => onStep(STEP_TR[step.slice(0, 3)] ?? step);

function queueNewSong(title, form, plan) {
  return addJob(title, async (onStep) => {
    const meta = { id: newId(title), title, createdAt: Date.now(), form, plan, mix: DEFAULT_MIX };
    mkdirSync(songDir(meta.id), { recursive: true });
    writeMeta(meta);
    const step = translate(onStep);
    await composeAndSplit(songDir(meta.id), { compositionPlan: plan, modelId: "music_v2_5" }, step);
    await convertVocals(songDir(meta.id), step);
    mix(songDir(meta.id), meta.mix, step);
  });
}

function queueRevoice(id, mixSettings) {
  const meta = readMeta(id);
  return addJob(`${meta.title} (ses yenileniyor)`, async (onStep) => {
    const step = translate(onStep);
    await convertVocals(songDir(id), step);
    const settings = mixSettings ?? meta.mix ?? DEFAULT_MIX;
    mix(songDir(id), settings, step);
    writeMeta({ ...readMeta(id), mix: settings });
  });
}

// ---------- HTTP ----------

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const part of req) {
    size += part.length;
    if (size > 200_000) throw new Error("İstek çok büyük.");
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
}

function sendAudio(req, res, file) {
  const { size } = statSync(file);
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  const headers = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  if (!range) {
    res.writeHead(200, { ...headers, "Content-Length": size });
    createReadStream(file).pipe(res);
    return;
  }
  const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (start > end || start >= size) {
    res.writeHead(416, { "Content-Range": `bytes */${size}` });
    res.end();
    return;
  }
  res.writeHead(206, { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
  createReadStream(file, { start, end }).pipe(res);
}

const mixValue = (value) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < -30 || number > 12) throw new Error("Ses ayarı -30 ile 12 dB arasında olmalı.");
  return number;
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const route = `${req.method} ${url.pathname}`;

    // Changes cost credits, so only this page may ask for them: no other site.
    if (req.method !== "GET") {
      const origin = req.headers.origin;
      if (origin && origin !== `http://localhost:${PORT}` && origin !== `http://127.0.0.1:${PORT}`) {
        return send(res, 403, { error: "Bu istek başka bir siteden geldi." });
      }
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
        return send(res, 415, { error: "JSON bekleniyor." });
      }
    }

    if (route === "GET /") {
      return send(res, 200, readFileSync(path.join(root, "ui.html"), "utf8"), "text/html; charset=utf-8");
    }
    if (route === "GET /api/state") {
      return send(res, 200, {
        hasVoice: Boolean(currentVoiceId()),
        songs: listSongs(),
        jobs: jobs.slice(-12).map(({ run, ...job }) => job),
      });
    }
    if (route === "POST /api/songs") {
      const form = await readJson(req);
      const title = String(form.title ?? "").trim().slice(0, 80);
      if (!title) throw new Error("Şarkıya bir ad ver.");
      if (!currentVoiceId()) throw new Error("Önce sesini klonlaman gerekiyor (clone-voice.js).");
      const takes = Math.min(3, Math.max(1, Math.round(Number(form.takes) || 1)));
      const plan = buildPlan(form);
      const saved = { style: form.style, avoid: form.avoid ?? "", lowRegister: form.lowRegister !== false, sections: form.sections };
      for (let take = 1; take <= takes; take++) {
        queueNewSong(takes > 1 ? `${title} (deneme ${take})` : title, saved, plan);
      }
      return send(res, 202, { queued: takes });
    }

    const audio = /^\/audio\/([^/]+)\/song\.mp3$/.exec(url.pathname);
    if (req.method === "GET" && audio && ID.test(audio[1])) {
      const file = path.join(songDir(audio[1]), "song.mp3");
      if (!existsSync(file)) return send(res, 404, { error: "Şarkı bulunamadı." });
      return sendAudio(req, res, file);
    }

    const action = /^\/api\/songs\/([^/]+)\/(mix|revoice)$/.exec(url.pathname);
    if (req.method === "POST" && action && ID.test(action[1]) && existsSync(metaPath(action[1]))) {
      const [, id, what] = action;
      const body = await readJson(req);
      const settings = { instrumentDb: mixValue(body.instrumentDb), vocalDb: mixValue(body.vocalDb) };
      if (what === "mix") {
        // Mixing is free; redoing the voice costs credits, so it is never done implicitly.
        if (!findPart(songDir(id), "vocals-mine")) throw new Error("Bu şarkının dengesi için önce sesi yenilemen gerekiyor.");
        mix(songDir(id), settings);
        writeMeta({ ...readMeta(id), mix: settings });
        return send(res, 200, { mixed: true });
      }
      if (!currentVoiceId()) throw new Error("Önce sesini klonlaman gerekiyor (clone-voice.js).");
      queueRevoice(id, settings);
      return send(res, 202, { queued: 1 });
    }

    return send(res, 404, { error: "Bulunamadı." });
  } catch (err) {
    return send(res, 400, { error: describe(err) });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Şarkı aracı hazır: http://localhost:${PORT}`);
});
