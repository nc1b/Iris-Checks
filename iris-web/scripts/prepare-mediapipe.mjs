// Prepares MediaPipe's runtime files in public/mp. next.config.ts calls this for every build and dev server, so it
// runs whatever the build command is (Vercel runs `next build` directly, which skips npm's prebuild step).
// - the WebAssembly files from node_modules, in a folder named for the installed version, so the browser always
//   gets the runtime that matches the JavaScript and can cache it for good;
// - the two models, downloaded once into public/mp/models. If a download fails the build carries on and the app
//   falls back to Google's copy of that model at runtime.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const MODELS = {
  "face_landmarker-float16-1.task": "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  "mobilenet_v3_large-float32-1.tflite": "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_large/float32/1/mobilenet_v3_large.tflite",
};

export function mediapipeVersion(root) {
  return JSON.parse(readFileSync(path.join(root, "node_modules/@mediapipe/tasks-vision/package.json"), "utf8")).version;
}

export async function prepareMediapipe(root, { log = console.log, warn = console.warn } = {}) {
  const version = mediapipeVersion(root);
  const out = path.join(root, "public/mp");
  mkdirSync(out, { recursive: true });

  // Only version folders this function made are removed (older MediaPipe versions).
  for (const entry of readdirSync(out)) {
    if (entry !== "models" && entry !== version && /^\d+\.\d+\.\d+/.test(entry)) rmSync(path.join(out, entry), { recursive: true, force: true });
  }
  const wasm = path.join(out, version, "wasm");
  if (!existsSync(path.join(wasm, "vision_wasm_internal.wasm"))) {
    mkdirSync(wasm, { recursive: true });
    cpSync(path.join(root, "node_modules/@mediapipe/tasks-vision/wasm"), wasm, { recursive: true });
    log(`mediapipe: runtime ${version} copied to public/mp/${version}/wasm`);
  }

  mkdirSync(path.join(out, "models"), { recursive: true });
  for (const [file, url] of Object.entries(MODELS)) {
    const dest = path.join(out, "models", file);
    if (existsSync(dest)) continue;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      log(`mediapipe: downloaded ${file}`);
    } catch (e) {
      warn(`mediapipe: couldn't download ${file} (${e instanceof Error ? e.message : e}); the app will load it from Google instead`);
    }
  }
  return version;
}

// Also runnable on its own: node scripts/prepare-mediapipe.mjs
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  prepareMediapipe(path.join(path.dirname(fileURLToPath(import.meta.url)), "..")).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
