// Prepares MediaPipe's runtime files in public/mediapipe before dev and build:
// - the WebAssembly files from node_modules, in a folder named for the installed version, so the browser always
//   gets the runtime that matches the JavaScript and can cache it for good;
// - the two models, downloaded once into public/mediapipe/models. If a download fails the build carries on and
//   the app falls back to Google's copy of that model at runtime.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = path.join(root, "node_modules/@mediapipe/tasks-vision");
const version = JSON.parse(readFileSync(path.join(pkg, "package.json"), "utf8")).version;
const out = path.join(root, "public/mediapipe");
mkdirSync(out, { recursive: true });

// Only folders this script made (old versions, and the unversioned folder used before) are removed.
for (const entry of readdirSync(out)) {
  if (entry !== "models" && entry !== version && (entry === "wasm" || /^\d+\.\d+\.\d+/.test(entry))) rmSync(path.join(out, entry), { recursive: true, force: true });
}
const wasm = path.join(out, version, "wasm");
if (!existsSync(wasm)) {
  mkdirSync(wasm, { recursive: true });
  cpSync(path.join(pkg, "wasm"), wasm, { recursive: true });
}

const MODELS = {
  "face_landmarker-float16-1.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "mobilenet_v3_large-float32-1.tflite": "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_large/float32/1/mobilenet_v3_large.tflite",
};
mkdirSync(path.join(out, "models"), { recursive: true });
for (const [file, url] of Object.entries(MODELS)) {
  const dest = path.join(out, "models", file);
  if (existsSync(dest)) continue;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
    console.log(`mediapipe: downloaded ${file}`);
  } catch (e) {
    console.warn(`mediapipe: couldn't download ${file} (${e instanceof Error ? e.message : e}); the app will load it from Google instead`);
  }
}
