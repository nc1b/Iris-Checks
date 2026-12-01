// MediaPipe's runtime and models are served from this site (prepared by scripts/prepare-mediapipe.mjs, which
// next.config.ts runs for every build), in versioned paths cached for a year. If this site's copy can't load, the
// same runtime version comes from the jsDelivr CDN and the models from Google, so a missing file never stops a check.
const VERSION = process.env.NEXT_PUBLIC_MEDIAPIPE_VERSION ?? "dev";

export const MEDIAPIPE_WASM_URLS = [`/mp/${VERSION}/wasm`, `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`];

export const FACE_LANDMARKER_MODEL_URLS = [
  "/mp/models/face_landmarker-float16-1.task",
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
];

export const IMAGE_EMBEDDER_MODEL_URLS = [
  "/mp/models/mobilenet_v3_large-float32-1.tflite",
  "https://storage.googleapis.com/mediapipe-models/image_embedder/mobilenet_v3_large/float32/1/mobilenet_v3_large.tflite",
];

type Vision = typeof import("@mediapipe/tasks-vision");
type Fileset = Awaited<ReturnType<Vision["FilesetResolver"]["forVisionTasks"]>>;

// Tries each runtime location, each model location, and each one first on the GPU, then the CPU.
export async function createWithFallback<T>(
  modelUrls: string[],
  make: (vision: Vision, fileset: Fileset, url: string, delegate: "GPU" | "CPU") => Promise<T>,
  delegates: ("GPU" | "CPU")[] = ["GPU", "CPU"],
): Promise<{ model: T; delegate: "GPU" | "CPU" }> {
  const vision = await import("@mediapipe/tasks-vision");
  let last: unknown;
  for (const wasm of MEDIAPIPE_WASM_URLS) {
    let fileset: Fileset;
    try {
      fileset = await vision.FilesetResolver.forVisionTasks(wasm);
    } catch (e) {
      last = e;
      continue;
    }
    for (const url of modelUrls) {
      for (const delegate of delegates) {
        try {
          return { model: await make(vision, fileset, url, delegate), delegate };
        } catch (e) {
          last = e;
        }
      }
    }
  }
  throw last instanceof Error ? last : new Error("The eye tracker couldn't load.");
}
