// MediaPipe's WebAssembly files are copied from node_modules into public/ by
// scripts/copy-mediapipe-wasm.mjs (run before dev and build), so they always
// match the installed @mediapipe/tasks-vision JavaScript.
export const MEDIAPIPE_WASM_URL = "/mediapipe/wasm";

export const FACE_LANDMARKER_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export const IMAGE_EMBEDDER_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_large/float32/1/mobilenet_v3_large.tflite";
