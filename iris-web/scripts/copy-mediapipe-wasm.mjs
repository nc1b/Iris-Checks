// Copies MediaPipe's WebAssembly runtime from node_modules into public/, so
// the browser always loads the same version as the installed JavaScript.
// A CDN URL with a hard-coded version silently drifted out of step on upgrade.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "node_modules/@mediapipe/tasks-vision/wasm");
const to = path.join(root, "public/mediapipe/wasm");

rmSync(to, { recursive: true, force: true });
mkdirSync(to, { recursive: true });
cpSync(from, to, { recursive: true });
