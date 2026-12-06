#!/usr/bin/env node
// Downloads the raw Mixkit source audio listed in assets/audio/manifest.json.
//
// The raw files (assets/audio/music/*.mp3, assets/audio/sfx/*.wav) are not tracked in git: the Mixkit
// licences do not allow redistributing the items on their own or together with source files. A fresh
// clone therefore has to fetch them once from the download_url recorded for every item in the manifest
// (the manifest and the cue sheet stay in the repository; the mixes built from these files are not
// tracked either).
//
//   node scripts/fetch-audio.mjs            download what is missing
//   node scripts/fetch-audio.mjs --check    only report what is missing (exit 1 if anything is)
//   node scripts/fetch-audio.mjs --force    download everything again
//
// Then rebuild the soundtrack: node scripts/build-audio.mjs
import { existsSync, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const AUDIO = join(ROOT, "assets", "audio");
const args = new Set(process.argv.slice(2));
const CHECK = args.has("--check");
const FORCE = args.has("--force");
const PARALLEL = 6;

const manifest = JSON.parse(readFileSync(join(AUDIO, "manifest.json"), "utf8"));

const target = (file) => {
  const p = resolve(AUDIO, file);
  if (!p.startsWith(AUDIO + sep)) throw new Error(`manifest entry escapes assets/audio: ${file}`);
  return p;
};
const present = (p) => existsSync(p) && statSync(p).size > 0;

// An error page can come back with a 200, so check the first bytes as well.
const looksLikeAudio = (file, buf) => {
  if (file.endsWith(".wav")) return buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WAVE";
  if (file.endsWith(".mp3")) return buf.subarray(0, 3).toString("latin1") === "ID3" || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  return buf.length > 0;
};

async function download(entry) {
  const out = target(entry.file);
  const res = await fetch(entry.download_url, { redirect: "follow" });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!looksLikeAudio(entry.file, buf)) throw new Error("downloaded bytes are not the expected audio");
  mkdirSync(dirname(out), { recursive: true });
  const part = out + ".part";
  await writeFile(part, buf);
  renameSync(part, out);
  return buf.length;
}

const missing = manifest.filter((e) => FORCE || !present(target(e.file)));
console.log(`${manifest.length} items in manifest.json, ${missing.length} to fetch`);
if (CHECK) {
  for (const e of missing) console.log("  missing", e.file);
  process.exit(missing.length ? 1 : 0);
}

let done = 0;
let bytes = 0;
const failed = [];
const queue = missing.slice();
async function worker() {
  for (let entry = queue.shift(); entry; entry = queue.shift()) {
    try {
      bytes += await download(entry);
      done++;
      console.log("  ok     ", entry.file);
    } catch (err) {
      failed.push(entry.file);
      console.log("  FAILED ", entry.file, "-", err.message || err);
    }
  }
}
await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
console.log(`fetched ${done} file(s), ${(bytes / 1048576).toFixed(1)} MB, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
