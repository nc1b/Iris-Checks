import { enhanceEyePhoto, type EnhanceReport } from "@/lib/eye-enhance";
import { eyeSquare, measureEye, type EyeMeasure } from "@/lib/eye-locate";
import { measureQuality, type QualityReport } from "@/lib/photo-quality";

export const GUIDE = { width: 0.8, aspect: 0.62, centerY: 0.42 };

export const MAX_SIDE = 1536;
export const JPEG_QUALITY = 0.9;

export type Rect = { x: number; y: number; w: number; h: number };

export function guideRect(viewW: number, viewH: number): Rect {
  const w = viewW * GUIDE.width;
  const h = Math.min(w * GUIDE.aspect, viewH * 0.8);
  return { x: (viewW - w) / 2, y: viewH * GUIDE.centerY - h / 2, w, h };
}

export function viewToVideo(r: Rect, viewW: number, viewH: number, videoW: number, videoH: number, mirrored = false): Rect {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const ox = (viewW - videoW * scale) / 2;
  const oy = (viewH - videoH * scale) / 2;
  const left = mirrored ? viewW - (r.x + r.w) : r.x;
  const x = Math.max(0, (left - ox) / scale);
  const y = Math.max(0, (r.y - oy) / scale);
  const w = Math.min(videoW - x, r.w / scale);
  const h = Math.min(videoH - y, r.h / scale);
  return { x, y, w, h };
}

export function viewPointToVideo(px: number, py: number, viewW: number, viewH: number, videoW: number, videoH: number, mirrored = false) {
  const r = viewToVideo({ x: px, y: py, w: 0, h: 0 }, viewW, viewH, videoW, videoH, mirrored);
  return { x: Math.min(1, Math.max(0, r.x / videoW)), y: Math.min(1, Math.max(0, r.y / videoH)) };
}

export type CapturedPhoto = {
  // An object URL for showing the photo; release it with releasePhoto when the photo is discarded.
  url: string;
  blob: Blob;
  enhancedBlob: Blob | null;
  enhance: EnhanceReport;
  burst: number;
  eye: EyeMeasure | null;
  photoW: number;
  photoH: number;
  eyeCanvas: HTMLCanvasElement | null;
  cropW: number;
  cropH: number;
  frameW: number;
  frameH: number;
  bytes: number;
  quality: QualityReport;
  source: "camera" | "file";
};

export type GuideFrame = { canvas: HTMLCanvasElement; cropW: number; cropH: number; frameW: number; frameH: number; crop: Rect; scale: number };

export function grabGuide(video: HTMLVideoElement, viewW: number, viewH: number, mirrored: boolean, into?: HTMLCanvasElement): GuideFrame {
  const frameW = video.videoWidth;
  const frameH = video.videoHeight;
  const crop = viewToVideo(guideRect(viewW, viewH), viewW, viewH, frameW, frameH, mirrored);
  const scale = Math.min(1, MAX_SIDE / Math.max(crop.w, crop.h));
  const outW = Math.max(1, Math.round(crop.w * scale));
  const outH = Math.max(1, Math.round(crop.h * scale));
  const canvas = into ?? document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, outW, outH);
  return { canvas, cropW: Math.round(crop.w), cropH: Math.round(crop.h), frameW, frameH, crop, scale: outW / crop.w };
}

// Encoding runs off the main thread where the browser supports it (toBlob is asynchronous), instead of the
// synchronous toDataURL, which froze the page for a moment on slower phones.
function toJpeg(canvas: HTMLCanvasElement, quality = JPEG_QUALITY): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The photo couldn't be encoded."))), "image/jpeg", quality));
}

export function releasePhoto(photo: CapturedPhoto | null) {
  if (!photo) return;
  URL.revokeObjectURL(photo.url);
  if (photo.eyeCanvas) photo.eyeCanvas.width = photo.eyeCanvas.height = 0;
}

const SAMPLE_W = 256;

function sampleQuality(source: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, side: number, into: HTMLCanvasElement) {
  const w = SAMPLE_W;
  const h = Math.max(8, Math.round((sh / sw) * w));
  into.width = w;
  into.height = h;
  const ctx = into.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  return { ...measureQuality(pixels, w, h, side), pixels };
}

// The photo, its quality and the eye position are all measured from this one frame, so what's shown, measured and
// uploaded always match.
export async function photoFromFrame(
  frame: GuideFrame,
  burst = 1,
  eyeHint: { x: number; y: number; r: number } | null = null,
  source: CapturedPhoto["source"] = "camera",
): Promise<CapturedPhoto> {
  const { canvas } = frame;
  const side = Math.min(frame.cropW, frame.cropH);
  const sampled = sampleQuality(canvas, 0, 0, canvas.width, canvas.height, side, document.createElement("canvas"));
  const quality: QualityReport = sampled
    ? { ok: sampled.ok, issues: sampled.issues, side: sampled.side, brightness: sampled.brightness, sharpness: sampled.sharpness, clipped: sampled.clipped, contrast: sampled.contrast }
    : measureQuality(canvas.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, side);
  const near = eyeHint && { x: (eyeHint.x - frame.crop.x) * frame.scale, y: (eyeHint.y - frame.crop.y) * frame.scale, r: eyeHint.r * frame.scale };
  const eye = measureEye(canvas, { near });
  const eyeCanvas = eye ? eyeSquare(canvas, eye.iris) : null;
  const enhanced = enhanceEyePhoto(canvas);
  // toBlob copies the canvas when called, so the camera may reuse its buffers straight away.
  const [blob, enhancedBlob] = await Promise.all([toJpeg(canvas), toJpeg(enhanced.canvas).catch(() => null)]);
  enhanced.canvas.width = enhanced.canvas.height = 0;
  return {
    url: URL.createObjectURL(blob),
    blob,
    enhancedBlob,
    eye,
    photoW: canvas.width,
    photoH: canvas.height,
    eyeCanvas,
    enhance: enhanced.report,
    burst,
    cropW: frame.cropW,
    cropH: frame.cropH,
    frameW: frame.frameW,
    frameH: frame.frameH,
    bytes: blob.size,
    quality,
    source,
  };
}

// A photo taken with the phone's own camera app or picked from the library. createImageBitmap with
// imageOrientation "from-image" applies the EXIF rotation, so sideways photos come out upright. HEIC (iPhone)
// decodes only where the browser supports it (Safari); elsewhere the caller explains what to do.
export async function photoFromFile(file: File): Promise<CapturedPhoto> {
  if (!/^image\//.test(file.type) && !/\.(heic|heif|jpe?g|png|webp)$/i.test(file.name)) throw new Error("That file isn't a photo.");
  let bitmap: ImageBitmap;
  try {
    // Older Safari rejects the orientation option; current browsers apply the photo's rotation by default anyway.
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
  } catch {
    if (/heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name))
      throw new Error("This browser can't open HEIC photos. On iPhone, open this page in Safari, or set Settings > Camera > Formats to Most Compatible, then try again.");
    throw new Error("That photo couldn't be opened. Try a JPEG or PNG, or take the photo here instead.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  const frame: GuideFrame = { canvas, cropW: bitmap.width, cropH: bitmap.height, frameW: bitmap.width, frameH: bitmap.height, crop: { x: 0, y: 0, w: bitmap.width, h: bitmap.height }, scale };
  bitmap.close();
  return photoFromFrame(frame, 1, null, "file");
}

export function captureGuide(video: HTMLVideoElement, viewW: number, viewH: number, mirrored: boolean): Promise<CapturedPhoto> {
  return photoFromFrame(grabGuide(video, viewW, viewH, mirrored));
}

export function motionBetween(a: Uint8ClampedArray | null, b: Uint8ClampedArray): number | null {
  if (!a || a.length !== b.length) return null;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < b.length; i += 16) {
    sum += Math.abs(0.299 * (a[i] - b[i]) + 0.587 * (a[i + 1] - b[i + 1]) + 0.114 * (a[i + 2] - b[i + 2]));
    n++;
  }
  return n ? sum / n : null;
}

export function sampleGuide(
  video: HTMLVideoElement,
  viewW: number,
  viewH: number,
  mirrored: boolean,
  canvas: HTMLCanvasElement,
): (QualityReport & { pixels: Uint8ClampedArray }) | null {
  if (!video.videoWidth) return null;
  const crop = viewToVideo(guideRect(viewW, viewH), viewW, viewH, video.videoWidth, video.videoHeight, mirrored);
  return sampleQuality(video, crop.x, crop.y, crop.w, crop.h, Math.round(Math.min(crop.w, crop.h)), canvas);
}
