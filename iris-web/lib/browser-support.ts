// What the camera checks need from the browser, checked before the camera is asked for. The site targets the
// browsers Next.js 16 supports: Safari 16.4+, Chrome/Edge 111+, Firefox 111+ (see README).
export type CameraSupport = { ok: true } | { ok: false; reason: "insecure" | "in_app" | "no_camera_api" | "too_old"; message: string };

// Links opened inside Instagram, Facebook, TikTok, Snapchat and similar apps often can't use the camera.
const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Line\/|Snapchat|TikTok|musical_ly|Twitter|LinkedInApp|GSA\/|; wv\)/i;

const OK: CameraSupport = { ok: true };
let cached: CameraSupport | null = null;

// For useSyncExternalStore: the same object each time, and "ok" while prerendering.
export const cameraSupportSnapshot = () => (cached ??= cameraSupport());
export const cameraSupportServer = () => OK;
export const noSubscribe = () => () => {};

export function cameraSupport(): CameraSupport {
  if (typeof window === "undefined") return OK;
  if (!window.isSecureContext)
    return { ok: false, reason: "insecure", message: "The camera only works on a secure (https) page. Open irischecks.app directly." };
  if (IN_APP.test(navigator.userAgent))
    return {
      ok: false,
      reason: "in_app",
      message: "This app's built-in browser often can't open the camera. Open this page in Safari or Chrome: tap ⋯ or the share button, then Open in browser.",
    };
  if (!navigator.mediaDevices?.getUserMedia)
    return { ok: false, reason: "no_camera_api", message: "This browser can't open the camera. Use Safari 16.4 or later on iPhone, or Chrome on Android." };
  if (typeof WebAssembly !== "object" || typeof HTMLCanvasElement.prototype.toBlob !== "function" || typeof createImageBitmap !== "function")
    return { ok: false, reason: "too_old", message: "This browser is too old for the eye checks. Update Safari or Chrome, then try again." };
  return { ok: true };
}
