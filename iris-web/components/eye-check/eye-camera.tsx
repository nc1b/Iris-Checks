"use client";

import {
  Camera,
  Check,
  Crosshair,
  Eye,
  Flashlight,
  FlashlightOff,
  Focus,
  Hand,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  ScanEye,
  Sun,
  SunDim,
  SwitchCamera,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { GUIDE, grabGuide, guideRect, motionBetween, photoFromFrame, releasePhoto, sampleGuide, viewPointToVideo, viewToVideo, type CapturedPhoto, type GuideFrame } from "@/lib/eye-capture";
import { coach as coachFor, type Coach, type CoachKey } from "@/lib/eye-coach";
import { loadFaceModel, measureEye, type EyeMeasure } from "@/lib/eye-locate";
import { QUALITY_LIMITS, type QualityReport } from "@/lib/photo-quality";
import { cn } from "@/lib/utils";

export type Facing = "environment" | "user";

type Controls = {
  zoom: { min: number; max: number; step: number } | null;
  focus: boolean;
  torch: boolean;
  exposure: { min: number; max: number; step: number } | null;
};

const NO_CONTROLS: Controls = { zoom: null, focus: false, torch: false, exposure: null };
const TORCH_AUTO_OFF_MS = 30_000;

const TICK_MS = 120;
const MAX_MOTION = 6;
const BURST_MS = 700;
const BEST_WINDOW_MS = 1500;
const AUTO_TICKS = 10;
const EXPOSURE_STEP_MS = 900;
const EYE_EVERY = 2;
const EYE_MISSES = 2;
const EYE_MAX_AGE_MS = 3000;
const FULL_SEARCH_EVERY = 4;
// A camera that opens but hasn't shown a picture after this long gets "Tap to start preview", Retry and Switch.
const FIRST_FRAME_MS = 5000;
// Ask for 1080p first; step up to 4K only if the eye is too small and the phone keeps up.
const START_RES = { width: 1920, height: 1080 };
const HIGH_RES = { width: 3840, height: 2160 };
const UPGRADE_AFTER_TICKS = 8;
const FAST_TICK_MS = 60;
const MAX_TICK_ERRORS = 3;

type CapabilitiesPlus = MediaTrackCapabilities & {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
  focusMode?: string[];
  pointsOfInterest?: unknown;
  exposureCompensation?: { min: number; max: number; step?: number };
  exposureMode?: string[];
  whiteBalanceMode?: string[];
};

type Live = QualityReport & { motion: number | null; steady: boolean };
// The best frame so far, with the eye position measured on that same frame (null if the eye wasn't measured on it).
type Best = { frame: GuideFrame; score: number; at: number; iris: { x: number; y: number; r: number } | null };

export function EyeCamera({
  facing,
  eyeLabel,
  avoidTorch,
  onFacing,
  onCapture,
  onClose,
  onUseNative,
}: {
  facing: Facing;
  eyeLabel: string;
  avoidTorch: boolean;
  onFacing: (f: Facing) => void;
  onCapture: (photo: CapturedPhoto) => void;
  onClose: () => void;
  onUseNative: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const sampleCanvas = useRef<HTMLCanvasElement | null>(null);
  const torchTimer = useRef<number | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [controls, setControls] = useState<Controls>(NO_CONTROLS);
  const [zoom, setZoom] = useState(1);
  const [torchOn, setTorchOn] = useState(false);
  const [torchAsk, setTorchAsk] = useState(false);
  const [focusAt, setFocusAt] = useState<{ x: number; y: number; ok: boolean } | null>(null);
  const [focusNote, setFocusNote] = useState<string | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [exposure, setExposure] = useState(0);
  const exposureManual = useRef(false);
  const exposureAt = useRef(0);
  const [auto, setAuto] = useState(true);
  const [autoHold, setAutoHold] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const capturingRef = useRef(false);
  const prevPixels = useRef<Uint8ClampedArray | null>(null);
  const goodTicks = useRef(0);
  const best = useRef<Best | null>(null);
  const framesSeen = useRef<number[]>([]);
  const [eye, setEye] = useState<LiveEye | null>(null);
  const eyeRef = useRef<{ m: EyeMeasure; at: number; misses: number } | null>(null);
  const eyeFresh = (now: number) => !!eyeRef.current && now - eyeRef.current.at < EYE_MAX_AGE_MS;
  const eyeScratch = useRef<HTMLCanvasElement | null>(null);
  const tickCount = useRef(0);
  const measureCount = useRef(0);
  const [coach, setCoach] = useState<Coach | null>(null);
  const [resolution, setResolution] = useState<string>("");
  const [attempt, setAttempt] = useState(0);
  const [screenLight, setScreenLight] = useState(false);
  const screenLightAuto = useRef(false);
  const [appliedFacing, setAppliedFacing] = useState<Facing | null>(null);
  const [viewSize, setViewSize] = useState<{ w: number; h: number } | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const [previewStalled, setPreviewStalled] = useState(false);
  const [focusFar, setFocusFar] = useState<number | null>(null);
  const bestCanvases = useRef<[HTMLCanvasElement, HTMLCanvasElement] | null>(null);
  const lastMedia = useRef<number | null>(null);
  const tickMs = useRef(0);
  const smallTicks = useRef(0);
  const upgraded = useRef(false);
  const tickErrors = useRef(0);
  const captureTimer = useRef<number | null>(null);
  const attemptRef = useRef(0);
  // Mirror from the camera the phone actually opened; it can ignore the facing mode that was asked for.
  const mirrored = (appliedFacing ?? facing) === "user";

  useEffect(() => {
    let cancelled = false;
    let current: MediaStream | null = null;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError("This browser can't open the camera. Try Chrome on Android or Safari on iPhone, and make sure the page is on https.");
        setStarting(false);
        return;
      }
      try {
        current = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: facing }, width: { ideal: START_RES.width }, height: { ideal: START_RES.height } },
        });
        if (cancelled) return current.getTracks().forEach((t) => t.stop());
        const track = current.getVideoTracks()[0];
        const caps = (track.getCapabilities?.() ?? {}) as CapabilitiesPlus;
        const settings = track.getSettings();
        const ev = caps.exposureCompensation;
        setControls({
          zoom: caps.zoom && caps.zoom.max > caps.zoom.min ? { min: caps.zoom.min, max: caps.zoom.max, step: caps.zoom.step || 0.1 } : null,
          focus: Boolean(caps.pointsOfInterest) || Boolean(caps.focusMode?.some((m) => m === "single-shot" || m === "manual")),
          torch: caps.torch === true,
          exposure: ev && ev.max > ev.min ? { min: ev.min, max: ev.max, step: ev.step || 0.1 } : null,
        });
        setExposure((settings as { exposureCompensation?: number }).exposureCompensation ?? 0);
        const keepAdjusting: Record<string, string> = {};
        if (caps.exposureMode?.includes("continuous")) keepAdjusting.exposureMode = "continuous";
        if (caps.focusMode?.includes("continuous")) keepAdjusting.focusMode = "continuous";
        if (caps.whiteBalanceMode?.includes("continuous")) keepAdjusting.whiteBalanceMode = "continuous";
        if (Object.keys(keepAdjusting).length) await track.applyConstraints({ advanced: [keepAdjusting as MediaTrackConstraintSet] }).catch(() => {});
        setZoom((settings as { zoom?: number }).zoom ?? caps.zoom?.min ?? 1);
        setResolution(settings.width && settings.height ? `${settings.width}×${settings.height}` : "");
        const applied = (settings as { facingMode?: string }).facingMode;
        setAppliedFacing(applied === "user" || applied === "environment" ? applied : null);
        const focusMin = (caps as { focusDistance?: { min?: number } }).focusDistance?.min;
        setFocusFar(typeof focusMin === "number" && focusMin > 0.12 ? focusMin : null);
        setStream(current);
        loadFaceModel().catch(() => {});
      } catch (e) {
        const name = e instanceof DOMException ? e.name : "";
        setError(
          name === "NotAllowedError" || name === "SecurityError"
            ? "Camera permission was blocked. Allow camera access for this site in your browser settings (the lock or camera icon next to the address), then try again."
            : name === "NotFoundError" || name === "OverconstrainedError"
              ? "No camera was found for that side. Try switching cameras."
              : name === "NotReadableError"
                ? "Another app is using the camera. Close it and try again."
                : "The camera couldn't start. Please try again.",
        );
      } finally {
        if (!cancelled) setStarting(false);
      }
    })();
    return () => {
      cancelled = true;
      current?.getTracks().forEach((t) => t.stop());
      setStream(null);
    };
  }, [facing, attempt]);

  // A camera can open and still send no picture (or the browser can refuse to play it until a tap). Nothing is
  // measured and the shutter stays off until a real frame arrives; if none does, the person gets ways out.
  useEffect(() => {
    const video = videoRef.current as (HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number }) | null;
    if (!video || !stream) return;
    let done = false;
    setPreviewReady(false);
    setPreviewStalled(false);
    video.srcObject = stream;
    const ready = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      setPreviewReady(true);
      setPreviewStalled(false);
    };
    const timer = window.setTimeout(() => !done && setPreviewStalled(true), FIRST_FRAME_MS);
    const watch = () => {
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(ready);
      else {
        const check = () => (video.videoWidth > 0 && video.readyState >= 2 ? ready() : !done && requestAnimationFrame(check));
        check();
      }
    };
    video.play().then(watch, () => {
      setPreviewStalled(true);
      watch();
    });
    return () => {
      done = true;
      window.clearTimeout(timer);
    };
  }, [stream]);

  // The oval is drawn from the same rectangle the photo is cropped to (guideRect), which also keeps it inside short
  // landscape screens. Turning the phone drops any frame picked before, since its crop no longer matches.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const ro = new ResizeObserver(() => {
      setViewSize({ w: view.clientWidth, h: view.clientHeight });
      best.current = null;
      goodTicks.current = 0;
      eyeRef.current = null;
    });
    ro.observe(view);
    return () => ro.disconnect();
  }, []);

  const tapToStart = () => {
    videoRef.current?.play().catch(() => {});
  };

  const tickRef = useRef<() => void>(() => {});
  useEffect(() => {
    if (!stream) return;
    let id = 0;
    const loop = () => {
      const started = performance.now();
      try {
        tickRef.current();
        tickErrors.current = 0;
      } catch (e) {
        console.error("camera check failed", e);
        if (++tickErrors.current >= MAX_TICK_ERRORS) {
          setError("Something went wrong with the camera view. Try again, or take the photo with your phone's camera instead.");
          return;
        }
      }
      tickMs.current = tickMs.current * 0.8 + (performance.now() - started) * 0.2;
      id = window.setTimeout(loop, TICK_MS);
    };
    id = window.setTimeout(loop, TICK_MS);
    return () => {
      window.clearTimeout(id);
      prevPixels.current = null;
      best.current = null;
      goodTicks.current = 0;
      lastMedia.current = null;
    };
  }, [stream]);

  async function changeExposure(value: number) {
    setExposure(value);
    try {
      await stream?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ exposureCompensation: value } as MediaTrackConstraintSet] });
    } catch {
    }
  }

  const track = () => stream?.getVideoTracks()[0];

  const setTorch = useCallback(
    async (on: boolean) => {
      const t = stream?.getVideoTracks()[0];
      if (!t) return;
      if (torchTimer.current) window.clearTimeout(torchTimer.current);
      const apply = (value: boolean) => t.applyConstraints({ advanced: [{ torch: value } as MediaTrackConstraintSet] });
      try {
        await apply(on);
        setTorchOn(on);
        if (on) {
          torchTimer.current = window.setTimeout(() => {
            apply(false).catch(() => {});
            setTorchOn(false);
          }, TORCH_AUTO_OFF_MS);
        }
      } catch {
        setTorchOn(false);
      }
    },
    [stream],
  );

  const finishCapture = useCallback(
    async (attempt: number) => {
      captureTimer.current = null;
      const video = videoRef.current;
      const view = viewRef.current;
      if (attempt !== attemptRef.current || !video?.videoWidth || !view) {
        capturingRef.current = false;
        setCapturing(false);
        return;
      }
      const now = performance.now();
      const kept = best.current && now - best.current.at < BEST_WINDOW_MS + BURST_MS ? best.current : null;
      const frame = kept?.frame ?? grabGuide(video, view.clientWidth, view.clientHeight, mirrored);
      // The eye position goes with the frame it was measured on, never a newer one.
      const iris = kept ? kept.iris : eyeFresh(now) ? eyeRef.current!.m.iris : null;
      const burst = framesSeen.current.filter((t) => now - t < BEST_WINDOW_MS + BURST_MS).length || 1;
      best.current = null;
      goodTicks.current = 0;
      setAutoHold(0);
      if (torchOn) void setTorch(false);
      navigator.vibrate?.(30);
      try {
        const photo = await photoFromFrame(frame, burst, iris);
        if (attempt !== attemptRef.current) return releasePhoto(photo);
        onCapture(photo);
      } catch (e) {
        console.error("photo capture failed", e);
        if (attempt === attemptRef.current) setError("The photo couldn't be saved on this phone. Try again, or use your phone's camera instead.");
      } finally {
        if (attempt === attemptRef.current) {
          capturingRef.current = false;
          setCapturing(false);
        }
      }
    },
    [mirrored, onCapture, setTorch, torchOn],
  );

  const capture = useCallback(() => {
    if (capturingRef.current || !previewReady || !videoRef.current?.videoWidth) return;
    capturingRef.current = true;
    setCapturing(true);
    const attempt = attemptRef.current;
    captureTimer.current = window.setTimeout(() => void finishCapture(attempt), BURST_MS);
  }, [finishCapture, previewReady]);

  // Leaving the camera, switching it, or retaking cancels anything still running from the old attempt.
  useEffect(
    () => () => {
      attemptRef.current++;
      if (captureTimer.current) window.clearTimeout(captureTimer.current);
      for (const c of bestCanvases.current ?? []) c.width = c.height = 0;
    },
    [],
  );

  useEffect(() => {
    tickRef.current = () => {
      const video = videoRef.current;
      const view = viewRef.current;
      if (!previewReady || !video?.videoWidth || !view) return;
      // Only a new camera frame counts: a stalled or slow camera repeats the last one, and repeats mustn't count
      // toward the auto-capture hold or the burst.
      const media = video.currentTime;
      if (media === lastMedia.current) return;
      lastMedia.current = media;
      sampleCanvas.current ??= document.createElement("canvas");
      const report = sampleGuide(video, view.clientWidth, view.clientHeight, mirrored, sampleCanvas.current);
      if (!report) return;
      const now = performance.now();
      const motion = motionBetween(prevPixels.current, report.pixels);
      prevPixels.current = report.pixels;
      const steady = motion !== null && motion < MAX_MOTION;
      const { pixels: _pixels, ...quality } = report;
      void _pixels;
      setLive({ ...quality, motion, steady });

      const g = viewToVideo(guideRect(view.clientWidth, view.clientHeight), view.clientWidth, view.clientHeight, video.videoWidth, video.videoHeight, mirrored);
      const locked = eyeFresh(now);
      let measuredNow: { x: number; y: number; r: number } | null = null;
      if (++tickCount.current % (locked ? EYE_EVERY : EYE_EVERY * 2) === 0) {
        eyeScratch.current ??= document.createElement("canvas");
        const last = locked ? eyeRef.current!.m.iris : null;
        const follow = !!last && ++measureCount.current % FULL_SEARCH_EVERY !== 0;
        const m = measureEye(video, { near: last, follow, scratch: eyeScratch.current, region: g, faceModel: false });
        const inside = m && m.iris.x > g.x && m.iris.x < g.x + g.w && m.iris.y > g.y && m.iris.y < g.y + g.h;
        if (inside) {
          eyeRef.current = { m, at: now, misses: 0 };
          measuredNow = m.iris;
        }
        else if (eyeRef.current) eyeRef.current = eyeRef.current.misses + 1 >= EYE_MISSES || !locked ? null : { ...eyeRef.current, misses: eyeRef.current.misses + 1 };
        setEye(eyeRef.current ? { m: eyeRef.current.m, videoW: video.videoWidth, videoH: video.videoHeight, viewW: view.clientWidth, viewH: view.clientHeight } : null);
      }
      const eyeSeen = eyeFresh(now);

      framesSeen.current = [...framesSeen.current.filter((t) => now - t < BEST_WINDOW_MS + BURST_MS), now];
      const score = quality.sharpness * (steady ? 1 : 0.5) * (quality.issues.includes("too_dark") || quality.issues.includes("glare") ? 0.6 : 1);
      // Two reusable canvases: the kept best frame and a spare that the next better frame is drawn into.
      const kept = best.current;
      if (!kept || now - kept.at > BEST_WINDOW_MS || score > kept.score) {
        bestCanvases.current ??= [document.createElement("canvas"), document.createElement("canvas")];
        const [a, b] = bestCanvases.current;
        const spare = kept?.frame.canvas === a ? b : a;
        best.current = { frame: grabGuide(video, view.clientWidth, view.clientHeight, mirrored, spare), score, at: now, iris: measuredNow };
      }

      // Too few pixels on the eye and a phone that's keeping up: ask the camera for more resolution, once.
      smallTicks.current = quality.issues.includes("too_small") && eyeSeen ? smallTicks.current + 1 : 0;
      if (!upgraded.current && smallTicks.current >= UPGRADE_AFTER_TICKS && tickMs.current < FAST_TICK_MS && Math.min(video.videoWidth, video.videoHeight) < 1500) {
        upgraded.current = true;
        const t = track();
        t?.applyConstraints({ width: { ideal: HIGH_RES.width }, height: { ideal: HIGH_RES.height } })
          .then(() => {
            const st = t.getSettings();
            if (st.width && st.height) setResolution(`${st.width}×${st.height}`);
            best.current = null;
          })
          .catch(() => {});
      }

      if (controls.exposure && !exposureManual.current && now - exposureAt.current > EXPOSURE_STEP_MS) {
        const { min, max, step } = controls.exposure;
        const delta = quality.issues.includes("too_dark") ? Math.max(step, 0.3) : quality.issues.includes("too_bright") || quality.issues.includes("glare") ? -Math.max(step, 0.3) : 0;
        if (delta) {
          exposureAt.current = now;
          const next = Math.min(max, Math.max(min, exposure + delta));
          if (next !== exposure) void changeExposure(next);
        }
      }
      if (mirrored && quality.issues.includes("too_dark") && !screenLightAuto.current) {
        screenLightAuto.current = true;
        setScreenLight(true);
      }

      const seen = eyeSeen ? eyeRef.current!.m : null;
      const advice = coachFor({ facing, quality, steady, eye: seen && { ...seen.iris, openness: seen.openness }, guide: g });
      setCoach(advice);

      goodTicks.current = advice.ready ? goodTicks.current + 1 : 0;
      setAutoHold(auto ? Math.min(1, goodTicks.current / AUTO_TICKS) : 0);
      if (auto && !capturingRef.current && goodTicks.current >= AUTO_TICKS) capture();
    };
  });

  function restart(next: Facing) {
    attemptRef.current++;
    if (captureTimer.current) window.clearTimeout(captureTimer.current);
    capturingRef.current = false;
    setCapturing(false);
    best.current = null;
    upgraded.current = false;
    setPreviewReady(false);
    setPreviewStalled(false);
    setStarting(true);
    setError(null);
    setTorchOn(false);
    setLive(null);
    setEye(null);
    setCoach(null);
    eyeRef.current = null;
    setScreenLight(false);
    screenLightAuto.current = false;
    if (next === facing) setAttempt((a) => a + 1);
    else onFacing(next);
  }

  useEffect(() => () => {
    if (torchTimer.current) window.clearTimeout(torchTimer.current);
  }, []);

  async function changeZoom(value: number) {
    setZoom(value);
    try {
      await track()?.applyConstraints({ advanced: [{ zoom: value } as MediaTrackConstraintSet] });
    } catch {
    }
  }

  async function tapToFocus(e: React.PointerEvent<HTMLDivElement>) {
    const view = viewRef.current;
    const video = videoRef.current;
    if (!view || !video?.videoWidth) return;
    const box = view.getBoundingClientRect();
    const px = e.clientX - box.left;
    const py = e.clientY - box.top;
    if (!controls.focus) {
      setFocusAt({ x: px, y: py, ok: false });
      setFocusNote("This browser doesn't let websites set the focus point. The camera focuses by itself: hold still for a second, about 10–15 cm away.");
      window.setTimeout(() => setFocusAt(null), 900);
      return;
    }
    const point = viewPointToVideo(px, py, box.width, box.height, video.videoWidth, video.videoHeight, mirrored);
    setFocusAt({ x: px, y: py, ok: true });
    try {
      await track()?.applyConstraints({
        advanced: [{ pointsOfInterest: [point], focusMode: "single-shot" } as unknown as MediaTrackConstraintSet],
      });
      setFocusNote(null);
    } catch {
      try {
        await track()?.applyConstraints({ advanced: [{ focusMode: "single-shot" } as unknown as MediaTrackConstraintSet] });
      } catch {
        setFocusNote("The camera didn't accept a focus point. It will keep focusing by itself.");
      }
    }
    window.setTimeout(() => setFocusAt(null), 900);
  }

  const hint = liveHint(live, { facing, torch: controls.torch && !avoidTorch, screenLight });
  const lightOn = screenLight && mirrored;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white [@media(orientation:landscape)_and_(max-height:520px)]:flex-row">
      <div ref={viewRef} className="relative flex-1 overflow-hidden" onPointerUp={tapToFocus} data-testid="camera-view">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className={cn("absolute inset-0 size-full object-cover", mirrored && "-scale-x-100")}
        />

        <EyeOverlay eye={eye} mirrored={mirrored} arrow={!!coach?.offCenter} />

        {coach && !error && (
          <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex justify-center" aria-live="polite" data-testid="coach">
            <div
              className={cn(
                "flex max-w-sm items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold shadow-lg backdrop-blur",
                coach.ready || capturing ? "bg-emerald-300 text-black" : "bg-black/70 text-white",
              )}
            >
              <CoachIcon k={capturing ? "ready" : coach.key} />
              <span>{capturing ? "Got it. Picking the sharpest frame…" : coach.text}</span>
            </div>
          </div>
        )}

        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[45%] border-2 transition-[border-color,box-shadow]",
            lightOn ? "shadow-[0_0_0_9999px_rgba(255,255,255,0.95)]" : "shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]",
            hint.good ? "border-white" : "border-white/50",
            lightOn && (hint.good ? "border-black" : "border-black/40"),
          )}
          style={
            viewSize
              ? (() => {
                  const g = guideRect(viewSize.w, viewSize.h);
                  return { left: g.x + g.w / 2, top: g.y + g.h / 2, width: g.w, height: g.h };
                })()
              : { width: `${GUIDE.width * 100}%`, aspectRatio: `${1 / GUIDE.aspect}`, top: `${GUIDE.centerY * 100}%` }
          }
        />

        {focusAt && (
          <span
            aria-hidden
            className={cn("pointer-events-none absolute size-16 -translate-x-1/2 -translate-y-1/2 rounded-full border-2", focusAt.ok ? "animate-ping border-white" : "border-white/40")}
            style={{ left: focusAt.x, top: focusAt.y }}
          />
        )}

        <div className="@container absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-4 pt-[max(1rem,env(safe-area-inset-top))]" onPointerUp={(e) => e.stopPropagation()}>
          <button type="button" onClick={onClose} aria-label="Close camera" className="flex size-12 shrink-0 items-center justify-center rounded-full bg-black/50 backdrop-blur">
            <X className="size-6" />
          </button>
          {/* With large text there isn't room beside the buttons, so the label takes its own row below them. */}
          <div className="order-none min-w-0 flex-1 rounded-2xl bg-black/50 px-3 py-2 text-center text-xs backdrop-blur @max-[22rem]:order-last @max-[22rem]:basis-full [@media(max-height:520px)]:[&>p+p]:hidden">
            <p className="font-medium">Fit the {eyeLabel} inside the oval</p>
            <p className="text-white/70">
              {(appliedFacing ?? facing) === "environment" ? "Rear camera · 10–15 cm away" : "Front camera · less detail"}
              {appliedFacing && appliedFacing !== facing ? " (the phone opened this one)" : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={() => restart(facing === "environment" ? "user" : "environment")}
            aria-label={facing === "environment" ? "Switch to front camera" : "Switch to rear camera"}
            className="flex size-12 shrink-0 items-center justify-center rounded-full bg-black/50 backdrop-blur"
          >
            <SwitchCamera className="size-6" />
          </button>
        </div>

        {(starting || (stream && !previewReady && !previewStalled && !error)) && (
          <div className="absolute inset-0 flex items-center justify-center" role="status" aria-label="Starting the camera">
            <Loader2 className="size-8 animate-spin" />
          </div>
        )}
        {(error || (previewStalled && !previewReady)) && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-black/80 p-8 text-center" onPointerUp={(e) => e.stopPropagation()}>
            <p role="alert" className="max-w-sm text-sm">
              {error ?? "The camera opened but the picture hasn't appeared yet."}
            </p>
            {!error && (
              <button type="button" onClick={tapToStart} className="inline-flex h-12 min-w-56 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-medium text-black">
                <Camera className="size-4" /> Tap to start preview
              </button>
            )}
            <button type="button" onClick={() => restart(facing)} className="inline-flex h-12 min-w-56 items-center justify-center gap-2 rounded-xl border border-white/40 px-4 text-sm font-medium">
              <RefreshCw className="size-4" /> Retry
            </button>
            <button
              type="button"
              onClick={() => restart(facing === "environment" ? "user" : "environment")}
              className="inline-flex h-12 min-w-56 items-center justify-center gap-2 rounded-xl border border-white/40 px-4 text-sm font-medium"
            >
              <SwitchCamera className="size-4" /> Switch camera
            </button>
            <button type="button" onClick={onUseNative} className="text-sm text-white/80 underline underline-offset-4">
              Use my phone&apos;s camera app instead
            </button>
          </div>
        )}
      </div>

      {/* Capped so the camera view keeps its room with large text; beside the view on short landscape screens. */}
      <div
        className="max-h-[45dvh] shrink-0 space-y-3 overflow-y-auto px-4 pb-6 pt-3 [@media(orientation:landscape)_and_(max-height:520px)]:max-h-none [@media(orientation:landscape)_and_(max-height:520px)]:w-[44%]"
        style={{ paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))" }}
      >
        <div className="grid grid-cols-2 gap-2 text-xs" aria-live="polite">
          <Chip ok={live ? !live.issues.some((i) => i === "too_dark" || i === "too_bright" || i === "glare") : null}>{hint.light}</Chip>
          <Chip ok={live ? !live.issues.includes("blur") : null}>{hint.sharp}</Chip>
          <Chip ok={live ? !!eye : null}>{eye ? (eye.m.pupilMm !== null ? `Pupil ${eye.m.pupilMm.toFixed(1)} mm` : "Eye found") : "Finding eye…"}</Chip>
          <Chip ok={live ? live.steady : null}>{live ? (live.steady ? "Steady" : "Moving") : "Steady …"}</Chip>
        </div>
        <div className={cn("text-[11px] text-white/70", !coach?.distance && "invisible")} data-testid="distance-meter" aria-hidden={!coach?.distance}>
          <div className="relative h-2 rounded-full bg-white/15">
            {coach?.distance && (
              <>
                <div
                  className="absolute inset-y-0 rounded-full bg-emerald-300/40"
                  style={{ left: `${coach.distance.okFrom * 100}%`, width: `${(coach.distance.okTo - coach.distance.okFrom) * 100}%` }}
                />
                <span
                  className={cn(
                    "absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-black transition-[left]",
                    coach.distance.value >= coach.distance.okFrom && coach.distance.value <= coach.distance.okTo ? "bg-emerald-300" : "bg-white",
                  )}
                  style={{ left: `${coach.distance.value * 100}%` }}
                />
              </>
            )}
          </div>
          <div className="mt-1 flex justify-between">
            <span>Too far</span>
            <span>Good</span>
            <span>Too close</span>
          </div>
        </div>
        <div className="flex items-center gap-3 text-[11px] text-white/70">
          <span className="w-14 shrink-0">Sharpness</span>
          <div className="relative h-1.5 flex-1 rounded-full bg-white/15" aria-label="Live sharpness">
            <div
              className={cn("h-full rounded-full transition-[width]", live && !live.issues.includes("blur") ? "bg-white" : "bg-white/50")}
              style={{ width: `${Math.min(100, ((live?.sharpness ?? 0) / (QUALITY_LIMITS.minSharpness * 3)) * 100)}%` }}
            />
            <span className="absolute -top-0.5 h-2.5 w-0.5 rounded bg-white/80" style={{ left: `${100 / 3}%` }} />
          </div>
        </div>
        <p className="min-h-[2lh] text-center text-xs text-white/70">
          {autoHold > 0 && !capturing
            ? "The photo takes itself in a moment…"
            : (focusNote ??
              (coach?.key === "too_dark" || coach?.key === "glare"
                ? hint.tip
                : focusFar && live?.issues.includes("blur")
                  ? `This camera can't focus closer than about ${Math.round(focusFar * 100)} cm. Hold it a little further away and add light.`
                  : `Fit the ${eyeLabel} in the oval, wide open.`))}
        </p>

        {controls.zoom && (
          <label className="flex items-center gap-3 text-xs">
            <span className="w-14 shrink-0 tabular-nums">Zoom {zoom.toFixed(1)}×</span>
            <input
              type="range"
              min={controls.zoom.min}
              max={controls.zoom.max}
              step={controls.zoom.step}
              value={zoom}
              onChange={(e) => void changeZoom(Number(e.target.value))}
              className="flex-1 accent-white"
              aria-label="Camera zoom"
            />
          </label>
        )}
        {controls.exposure && (
          <label className="flex items-center gap-3 text-xs">
            <span className="w-14 shrink-0 tabular-nums">Light {exposure > 0 ? "+" : ""}{exposure.toFixed(1)}</span>
            <input
              type="range"
              min={controls.exposure.min}
              max={controls.exposure.max}
              step={controls.exposure.step}
              value={exposure}
              onChange={(e) => {
                exposureManual.current = true;
                void changeExposure(Number(e.target.value));
              }}
              className="flex-1 accent-white"
              aria-label="Camera brightness"
            />
          </label>
        )}

        {controls.zoom && zoom > controls.zoom.min + 0.05 && (
          <p className="text-center text-[11px] text-white/60">
            Zoom past your phone&apos;s optical lens is digital: the eye looks bigger but gains no detail. Moving closer (10–15 cm) is better.
          </p>
        )}

        {torchAsk && (
          <div className="rounded-2xl bg-white/10 p-3 text-xs">
            <p className="font-medium">Use the flashlight?</p>
            <p className="mt-1 text-white/80">
              Daylight from a window or a bright room lamp works better and is more comfortable. The flashlight is very bright up close and often adds a reflection
              that hides the eye. If you use it: hold the phone slightly to the side, keep it on only for the photo (it turns off by itself), and don&apos;t use it
              for babies or for anyone with eye pain, light sensitivity, a recent eye injury or light-triggered seizures.
            </p>
            {avoidTorch && <p className="mt-1 font-medium">You said light bothers your eye, so we suggest keeping it off.</p>}
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => setTorchAsk(false)} className="flex-1 rounded-xl bg-white px-3 py-2 font-medium text-black">
                Keep it off
              </button>
              <button
                type="button"
                onClick={() => {
                  setTorchAsk(false);
                  void setTorch(true);
                }}
                className="flex-1 rounded-xl border border-white/40 px-3 py-2"
              >
                Turn on briefly
              </button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between">
          <div className="flex w-16 flex-col items-start gap-1 text-[10px] text-white/50">
            <button
              type="button"
              onClick={() => setAuto((a) => !a)}
              aria-pressed={auto}
              className={cn("rounded-full px-2 py-1 text-[11px] font-medium", auto ? "bg-white text-black" : "bg-white/15 text-white")}
            >
              Auto {auto ? "on" : "off"}
            </button>
            <span>{resolution}</span>
          </div>
          <button
            type="button"
            onClick={capture}
            disabled={!stream || !previewReady || capturing}
            aria-label={previewReady ? "Take photo" : "Take photo (waiting for the camera picture)"}
            className="relative flex size-[72px] items-center justify-center rounded-full border-4 border-white/40 bg-white/20 transition active:scale-95 disabled:opacity-60"
          >
            <svg className="absolute inset-[-4px] -rotate-90" viewBox="0 0 72 72" aria-hidden>
              <circle cx="36" cy="36" r="34" fill="none" stroke="white" strokeWidth="4" strokeDasharray={2 * Math.PI * 34} strokeDashoffset={2 * Math.PI * 34 * (1 - (capturing ? 1 : autoHold))} />
            </svg>
            {capturing ? <Loader2 className="size-7 animate-spin" /> : <Camera className="size-7" />}
          </button>
          <div className="flex w-16 justify-end">
            {mirrored && (
              <button
                type="button"
                onClick={() => setScreenLight((v) => !v)}
                aria-label={screenLight ? "Turn screen light off" : "Light the eye with the screen"}
                aria-pressed={screenLight}
                className={cn("flex size-11 items-center justify-center rounded-full", screenLight ? "bg-white text-black" : "bg-white/15")}
              >
                {screenLight ? <Sun className="size-5" /> : <SunDim className="size-5" />}
              </button>
            )}
            {controls.torch && facing === "environment" && (
              <button
                type="button"
                onClick={() => (torchOn ? void setTorch(false) : setTorchAsk(true))}
                aria-label={torchOn ? "Turn flashlight off" : "Flashlight options"}
                aria-pressed={torchOn}
                className={cn("flex size-11 items-center justify-center rounded-full", torchOn ? "bg-white text-black" : "bg-white/15")}
              >
                {torchOn ? <Flashlight className="size-5" /> : <FlashlightOff className="size-5" />}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

type LiveEye = { m: EyeMeasure; videoW: number; videoH: number; viewW: number; viewH: number };

function EyeOverlay({ eye: live, mirrored, arrow }: { eye: LiveEye | null; mirrored: boolean; arrow: boolean }) {
  if (!live) return null;
  const { m: eye, viewW: vw, viewH: vh, videoW, videoH } = live;
  const scale = Math.max(vw / videoW, vh / videoH);
  const ox = (vw - videoW * scale) / 2;
  const oy = (vh - videoH * scale) / 2;
  const at = (p: { x: number; y: number }) => {
    const x = p.x * scale + ox;
    return { x: mirrored ? vw - x : x, y: p.y * scale + oy };
  };
  const c = at(eye.iris);
  const r = eye.iris.r * scale;
  const g = eye.glint && at(eye.glint);
  const target = { x: vw / 2, y: vh * GUIDE.centerY };
  const len = Math.hypot(target.x - c.x, target.y - c.y);
  const ux = len ? (target.x - c.x) / len : 0;
  const uy = len ? (target.y - c.y) / len : 0;
  const start = { x: c.x + ux * (r + 6), y: c.y + uy * (r + 6) };
  const end = { x: target.x - ux * 6, y: target.y - uy * 6 };
  const head = (side: number) => `${end.x - ux * 12 + side * uy * 8},${end.y - uy * 12 - side * ux * 8}`;
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 z-10 size-full" viewBox={`0 0 ${vw} ${vh}`}>
      {arrow && len > r + 24 && (
        <g stroke="#86efac" strokeWidth={4} strokeLinecap="round" fill="#86efac">
          <line x1={start.x} y1={start.y} x2={end.x} y2={end.y} />
          <polygon points={`${end.x},${end.y} ${head(1)} ${head(-1)}`} />
        </g>
      )}
      <circle cx={c.x} cy={c.y} r={r} fill="none" stroke="white" strokeWidth={2} strokeOpacity={0.9} />
      {eye.pupilR !== null && <circle cx={c.x} cy={c.y} r={eye.pupilR * scale} fill="none" stroke="#86efac" strokeWidth={2} />}
      {g && <circle cx={g.x} cy={g.y} r={Math.max(3, r * 0.08)} fill="#bae6fd" />}
      <text x={c.x} y={c.y - r - 8} textAnchor="middle" fill="white" fontSize={12} style={{ paintOrder: "stroke", stroke: "rgba(0,0,0,0.6)", strokeWidth: 3 }}>
        {eye.method === "face-model" ? "Iris · face model" : "Iris"}
      </text>
    </svg>
  );
}

const COACH_ICONS: Record<CoachKey, typeof Camera> = {
  starting: Loader2,
  too_dark: Sun,
  glare: SunDim,
  find_eye: ScanEye,
  find_eye_blurry: Minimize2,
  back_up: Minimize2,
  closer: Maximize2,
  center: Crosshair,
  focus: Focus,
  open_wider: Eye,
  hold_still: Hand,
  ready: Check,
};

function CoachIcon({ k }: { k: CoachKey }) {
  const Icon = COACH_ICONS[k];
  return <Icon className={cn("size-5 shrink-0", k === "starting" && "animate-spin")} aria-hidden />;
}

function Chip({ ok, children }: { ok: boolean | null; children: React.ReactNode }) {
  return (
    <span className={cn("truncate rounded-full px-3 py-1 text-center", ok === null ? "bg-white/10 text-white/60" : ok ? "bg-white text-black" : "bg-white/15 text-white")}>{children}</span>
  );
}

function liveHint(q: QualityReport | null, opts: { facing: Facing; torch: boolean; screenLight: boolean }) {
  if (!q) return { good: false, light: "Light …", sharp: "Focus …", size: "Size …", tip: "Tap the eye on screen to focus." };
  const light = q.issues.includes("too_dark") ? "Too dark" : q.issues.includes("too_bright") ? "Too bright" : q.issues.includes("glare") ? "Glare" : "Light good";
  const sharp = q.issues.includes("blur") ? "Blurry" : "Sharp";
  const size = q.side < QUALITY_LIMITS.minSide ? "Low detail" : "Detail good";
  const tip = q.issues.includes("too_dark")
    ? opts.facing === "environment" && opts.torch
      ? "Face a window or bright lamp, or tap the flashlight button for a moment of extra light."
      : opts.facing === "user" && !opts.screenLight
        ? "Tap the sun button to light the eye with the screen, or face a window or bright lamp."
        : "Face a window or bright lamp, with the light in front of the person. Turn screen brightness up."
    : q.issues.includes("glare") || q.issues.includes("too_bright")
      ? "Tilt the phone a little or move away from direct light."
      : q.issues.includes("blur")
        ? "Hold still and tap the eye to focus. Too close blurs too."
        : q.issues.includes("too_small")
          ? "This camera gives little detail here. Use the rear camera if you can."
          : "Looks good. Keep the eye wide open, look just past the phone, and take the photo.";
  return { good: q.ok, light, sharp, size, tip };
}
