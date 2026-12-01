// MediaPipe's runtime and models are served from this site (see scripts/copy-mediapipe-wasm.mjs), in versioned
// paths cached for a year. Google's copy of each model is the fallback, so a missing or failed download can be
// retried from elsewhere.
const VERSION = process.env.NEXT_PUBLIC_MEDIAPIPE_VERSION ?? "dev";

export const MEDIAPIPE_WASM_URL = `/mediapipe/${VERSION}/wasm`;

export const FACE_LANDMARKER_MODEL_URLS = [
  "/mediapipe/models/face_landmarker-float16-1.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
];

export const IMAGE_EMBEDDER_MODEL_URLS = [
  "/mediapipe/models/mobilenet_v3_large-float32-1.tflite",
  "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_large/float32/1/mobilenet_v3_large.tflite",
];

// Tries each model location in turn, and each one first on the GPU, then the CPU.
export async function createWithFallback<T>(urls: string[], make: (url: string, delegate: "GPU" | "CPU") => Promise<T>): Promise<{ model: T; delegate: "GPU" | "CPU" }> {
  let last: unknown;
  for (const url of urls) {
    for (const delegate of ["GPU", "CPU"] as const) {
      try {
        return { model: await make(url, delegate), delegate };
      } catch (e) {
        last = e;
      }
    }
  }
  throw last instanceof Error ? last : new Error("The eye tracker couldn't load.");
}
