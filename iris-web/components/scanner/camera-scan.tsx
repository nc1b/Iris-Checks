"use client";

import { useAuth } from "@clerk/nextjs";
import type { FaceLandmarker, NormalizedLandmark } from "@mediapipe/tasks-vision";
import { createWithFallback, FACE_LANDMARKER_MODEL_URLS, MEDIAPIPE_WASM_URL } from "@/lib/mediapipe";
import { AlertTriangle, ArrowLeft, Camera, Check, CheckCircle2, CircleDashed, Hand, Loader2, RotateCcw, Save, Volume2, VolumeX, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cameraSupportServer, cameraSupportSnapshot, noSubscribe, type CameraSupport } from "@/lib/browser-support";
import { SupportNotice } from "./support-notice";
import { CHECK_VIEWS, overallSummary, StatusBadge, statusMeaning, usualRange } from "@/components/dashboard/status";
import type { StimulusColor } from "@/lib/analysis";
import {
  CLOSE_UP,
  combineEyes,
  EYE_ORDER,
  EYE_PROTOCOL,
  FLASH_DARK_TOP,
  frameChecks,
  irisWindow,
  IMAGE_SIDE,
  LIGHT,
  LineUpHold,
  MATCH_DISTANCE,
  nextScreenLight,
  OTHER_EYE,
  PRECISION_CROP,
  PupilStability,
  recordedIrisPx,
  recordFrame,
  SCREEN_LIGHT,
  Steadiness,
  Throttled,
  type CameraScanResult,
  type EyeRecording,
  type ImageSide,
  type PersonEye,
  type RecordingState,
} from "@/lib/camera-scan";
import { SCAN_STEPS } from "@/lib/checks";
import {
  captureEyePhoto,
  embedEyePhoto,
  type PhotoCondition,
  type PhotoMatchResponse,
} from "@/lib/eye-photo";
import type { Scan, ScanMetrics } from "@/lib/dashboard-types";
import { eyeAspectRatio, LANDMARKS } from "@/lib/pupil";
import { IRIS_DIAMETER_MM } from "@/lib/reference";
import { HAZE, rateScan } from "@/lib/scan-rating";
import { greyFrame, type IrisGuess } from "@/lib/eye-search";
import { EyeTracker, readEye, type EyeReading, type FaceEye, type FrameSource } from "@/lib/eye-tracker";
import { cn } from "@/lib/utils";
import { queueScan } from "@/lib/pending-scans";
import { PhotoMatch, type PhotoState } from "./photo-match";


const MANUAL_START_MS = 6000;
const SAVE_TIMEOUT_MS = 20_000;

function newSubmissionId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
// No new camera frame for this long while recording means the phone paused us (a call, the screen locking, the
// app in the background, or the camera muted); that eye is recorded again rather than analysed with a hole in it.
const STALL_MS = 600;
const FIRST_FRAME_MS = 6000;
// After this many good frames in a row, an earlier frame-processing error is forgotten.
const ERROR_RESET_FRAMES = 30;
const TRACK_WINDOW = 30;
const FACE_REUSE_MS = 700;
const FACE_MAX_GAP_MS = 500;
const RING = { x: 0.5, y: 0.22, radius: 0.18 };
const IRIS_IN_RING = 0.4;

type Phase = "intro" | "loading" | "align" | "countdown" | "recording" | "results";

type StepStatus = "waiting" | "ok" | "error";
type Startup = { camera: StepStatus; model: StepStatus; frame: StepStatus };
const STARTUP_IDLE: Startup = { camera: "waiting", model: "waiting", frame: "waiting" };

type VideoFrameMeta = { presentedFrames?: number; captureTime?: number; expectedDisplayTime?: number; mediaTime?: number };
type VideoWithFrames = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
};
type Loop = { kind: "vfc" | "raf"; id: number };

type Align = {
  found: boolean;
  centered: boolean;
  distance: "far" | "close" | "ok" | null;
  matching: boolean;
  pupilUnseen: boolean;
  closeness: number;
  open: boolean;
  sharp: boolean;
  covered: boolean;
  steady: boolean;
  pupilMm: number | null;
  tracking: number;
  hold: number;
  light: "dark" | "ok" | "bright" | null;
  screen: number;
};

const EMPTY_ALIGN: Align = {
  found: false,
  centered: false,
  distance: null,
  matching: false,
  pupilUnseen: false,
  closeness: 0,
  open: false,
  sharp: false,
  covered: false,
  steady: false,
  pupilMm: null,
  tracking: 0,
  hold: 0,
  light: null,
  screen: 0,
};

const STIM_BG: Record<StimulusColor, string> = { white: "#ffffff", red: "#ff0000", blue: "#0000ff" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function CameraScan() {
  const { isLoaded, isSignedIn, getToken } = useAuth();
  const router = useRouter();

  const [phase, setPhase] = useState<Phase>("intro");
  const [eye, setEye] = useState<PersonEye>("right");
  const [consent, setConsent] = useState(false);
  const support = useSyncExternalStore(noSubscribe, cameraSupportSnapshot, cameraSupportServer);
  const [error, setError] = useState<string | null>(null);
  const [waitingForCamera, setWaitingForCamera] = useState(false);
  const [align, setAlign] = useState<Align>(EMPTY_ALIGN);
  const [manualStart, setManualStart] = useState(false);
  const [countdown, setCountdown] = useState(3);
  const [flash, setFlash] = useState<StimulusColor | null>(null);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState<CameraScanResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  // The saved scan, once saved. A photo match still running at that point is added to this same scan when it ends.
  const [saved, setSaved] = useState<{ id: string; match: "pending" | "added" | "failed" | "none" } | null>(null);
  const submissionRef = useRef<string>("");
  const [voice, setVoice] = useState(true);
  const [photo, setPhoto] = useState<PhotoState>({ status: "none" });
  const [startup, setStartup] = useState<Startup>(STARTUP_IDLE);
  const [notice, setNotice] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const cropRef = useRef<HTMLCanvasElement | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const loopRef = useRef<Loop | null>(null);
  const lastTsRef = useRef(0);
  const lastMediaRef = useRef<number | null>(null);
  const lastFrameAtRef = useRef(0);
  const frameIdRef = useRef(0);
  const attemptRef = useRef(0);
  const onlyEyeRef = useRef<PersonEye | null>(null);
  const errorsRef = useRef({ count: 0, good: 0, restarted: false });
  const delegateRef = useRef<"GPU" | "CPU">("GPU");
  const flashElRef = useRef<HTMLDivElement>(null);
  const flashTimesRef = useRef<{ on: number | null; off: number | null }>({ on: null, off: null });
  const watchdogRef = useRef<number | null>(null);
  const phaseRef = useRef<Phase>("intro");
  const eyeRef = useRef<PersonEye>("right");
  const holdRef = useRef(new LineUpHold());
  const steadyRef = useRef(new Steadiness());
  const stableRef = useRef(new PupilStability());
  const trackRef = useRef<boolean[]>([]);
  const pupilMmRef = useRef<number | null>(null);
  const trackerRef = useRef(new EyeTracker());
  const greyRef = useRef<HTMLCanvasElement | null>(null);
  const otherSeenRef = useRef(0);
  const [debug] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("debug"));
  const debugRef = useRef<HTMLCanvasElement>(null);
  const screenRef = useRef(0);
  const firstEyeRef = useRef<{ irisR: number } | null>(null);
  const [screen, setScreen] = useState(0);
  const frameCountRef = useRef(0);
  const recordingRef = useRef<RecordingState | null>(null);
  const recordingsRef = useRef<Record<PersonEye, EyeRecording | null>>({ right: null, left: null });
  const frameRef = useRef<(f: { now: number; meta?: VideoFrameMeta }) => void>(() => {});
  const timersRef = useRef<number[]>([]);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const voiceRef = useRef(true);
  const eyePhotosRef = useRef<Record<PersonEye, { canvas: HTMLCanvasElement; score: number; at: number } | null>>({ right: null, left: null });

  useEffect(() => {
    if (isLoaded && !isSignedIn) router.replace("/sign-in");
  }, [isLoaded, isSignedIn, router]);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);
  useEffect(() => {
    eyeRef.current = eye;
  }, [eye]);
  useEffect(() => {
    voiceRef.current = voice;
    if (!voice) window.speechSynthesis?.cancel();
  }, [voice]);

  const say = useCallback((text: string) => {
    if (!voiceRef.current || typeof window === "undefined" || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
  }, []);

  const clearTimers = useCallback(() => {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }, []);

  const cancelLoop = useCallback(() => {
    const loop = loopRef.current;
    loopRef.current = null;
    if (!loop) return;
    if (loop.kind === "vfc") (videoRef.current as VideoWithFrames | null)?.cancelVideoFrameCallback?.(loop.id);
    else cancelAnimationFrame(loop.id);
  }, []);

  const setFlashNow = useCallback((color: StimulusColor | null) => {
    const el = flashElRef.current;
    if (el) el.style.background = color ? `linear-gradient(#000 ${FLASH_DARK_TOP * 100}%, ${STIM_BG[color]} ${FLASH_DARK_TOP * 100}%)` : "#000";
    setFlash(color);
  }, []);

  const stopWatchdog = useCallback(() => {
    if (watchdogRef.current !== null) window.clearInterval(watchdogRef.current);
    watchdogRef.current = null;
  }, []);

  const stopCamera = useCallback(() => {
    cancelLoop();
    stopWatchdog();
    streamRef.current?.getTracks().forEach((t) => {
      t.onended = null;
      t.onmute = null;
      t.stop();
    });
    streamRef.current = null;
    const video = videoRef.current;
    if (video) video.srcObject = null;
    clearTimers();
    wakeLockRef.current?.release().catch(() => {});
    wakeLockRef.current = null;
    if (typeof document !== "undefined" && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, [cancelLoop, clearTimers, stopWatchdog]);

  useEffect(
    () => () => {
      stopCamera();
      window.speechSynthesis?.cancel();
    },
    [stopCamera],
  );

  const frameSource = useCallback((video: HTMLVideoElement): FrameSource => {
    cropRef.current ??= document.createElement("canvas");
    greyRef.current ??= document.createElement("canvas");
    const crop = cropRef.current;
    const grey = greyRef.current;
    return {
      width: video.videoWidth,
      height: video.videoHeight,
      grey: () => greyFrame(video, grey),
      crop: (cx, cy, half, size) => {
        if (crop.width !== size || crop.height !== size) {
          crop.width = size;
          crop.height = size;
        }
        const ctx = crop.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(video, cx - half, cy - half, half * 2, half * 2, 0, 0, size, size);
        return ctx.getImageData(0, 0, size, size);
      },
    };
  }, []);

  const drawOverlay = useCallback((target: EyeReading | null, other: EyeReading | null, locked: boolean, vw: number, vh: number) => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw;
      canvas.height = vh;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, vw, vh);
    const line = Math.max(2, vw / 420);
    if (other) {
      ctx.setLineDash([line * 3, line * 3]);
      ctx.lineWidth = line;
      ctx.strokeStyle = "rgba(255,255,255,0.35)";
      ctx.beginPath();
      ctx.arc(other.cx, other.cy, other.irisR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (!target) return;
    const { cx, cy, irisR, pupilR } = target;
    ctx.lineWidth = line * 1.4;
    ctx.strokeStyle = locked ? "rgba(134,239,172,0.95)" : "rgba(255,255,255,0.9)";
    ctx.shadowColor = ctx.strokeStyle;
    ctx.shadowBlur = irisR * 0.3;
    ctx.beginPath();
    ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.shadowBlur = 0;
    if (Number.isFinite(pupilR)) {
      ctx.lineWidth = line;
      ctx.strokeStyle = "rgba(255,255,255,0.95)";
      ctx.beginPath();
      ctx.arc(cx, cy, pupilR, 0, Math.PI * 2);
      ctx.stroke();
    }
    const tick = irisR * 0.18;
    ctx.lineWidth = line * 0.8;
    ctx.strokeStyle = "rgba(255,255,255,0.7)";
    ctx.beginPath();
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(cx + dx * (irisR + tick * 0.4), cy + dy * (irisR + tick * 0.4));
      ctx.lineTo(cx + dx * (irisR + tick * 1.6), cy + dy * (irisR + tick * 1.6));
    }
    ctx.stroke();
    if (target.glint) {
      const g = ctx.createRadialGradient(target.glint.x, target.glint.y, 0, target.glint.x, target.glint.y, irisR * 0.18);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.4, "rgba(186,230,253,0.9)");
      g.addColorStop(1, "rgba(186,230,253,0)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(target.glint.x, target.glint.y, irisR * 0.18, 0, Math.PI * 2);
      ctx.fill();
    }
  }, []);

  const enterAlign = useCallback(
    (next: PersonEye) => {
      clearTimers();
      holdRef.current.reset();
      steadyRef.current.reset();
      stableRef.current.reset();
      trackerRef.current.reset();
      faceRef.current.reset();
      otherSeenRef.current = 0;
      trackRef.current = [];
      pupilMmRef.current = null;
      setAlign(EMPTY_ALIGN);
      setManualStart(false);
      setEye(next);
      eyeRef.current = next;
      phaseRef.current = "align";
      setPhase("align");
      say(`Cover your ${OTHER_EYE[next]} eye with your hand, and bring the phone close to your ${next} eye.`);
      timersRef.current.push(window.setTimeout(() => setManualStart(true), MANUAL_START_MS));
    },
    [clearTimers, say],
  );

  const runPhotoMatch = useCallback(async () => {
    const photos = eyePhotosRef.current;
    const eyes = EYE_ORDER.filter((e) => photos[e]);
    if (eyes.length === 0) {
      setPhoto({ status: "none" });
      return;
    }
    setPhoto({ status: "loading" });
    try {
      const json = await withTimeout(
        (async () => {
          const body: Partial<Record<PersonEye, number[]>> = {};
          for (const e of eyes) body[e] = await embedEyePhoto(photos[e]!.canvas);
          const token = await withTimeout(getToken(), 10_000, "Signing in took too long.").catch(() => null);
          const res = await fetch("/api/photo-match", {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            body: JSON.stringify({ eyes: body }),
          });
          const data = (await res.json().catch(() => ({}))) as PhotoMatchResponse & { error?: string };
          if (!res.ok) throw new Error(data.error || "The photo match didn't finish.");
          return data;
        })(),
        45_000,
        "The photo match took too long. Your other results are still fine to save.",
      );
      setPhoto({ status: "done", data: json });
    } catch (e) {
      console.error("photo match failed", e);
      setPhoto({ status: "error", error: e instanceof Error ? e.message : "The photo match didn't finish." });
    }
  }, [getToken]);

  const finishEye = useCallback(() => {
    const current = recordingRef.current;
    recordingRef.current = null;
    stopWatchdog();
    setFlashNow(null);
    if (!current) return;
    current.rec.screen = screenRef.current;
    current.rec.flash = { ...flashTimesRef.current };
    recordingsRef.current[current.eye] = current.rec;
    const size = recordedIrisPx(current.rec, IMAGE_SIDE[current.eye]);
    if (current.eye === EYE_ORDER[0]) firstEyeRef.current = size === null ? null : { irisR: size };
    const next = onlyEyeRef.current ? null : EYE_ORDER[EYE_ORDER.indexOf(current.eye) + 1];
    onlyEyeRef.current = null;
    setNotice(null);
    if (next) {
      enterAlign(next);
      return;
    }
    stopCamera();
    submissionRef.current = newSubmissionId();
    setSaved(null);
    setResult(combineEyes(recordingsRef.current));
    void runPhotoMatch();
    phaseRef.current = "results";
    setPhase("results");
    say("Scan complete.");
  }, [enterAlign, runPhotoMatch, say, setFlashNow, stopCamera, stopWatchdog]);

  const finishRef = useRef(finishEye);
  useEffect(() => {
    finishRef.current = finishEye;
  }, [finishEye]);

  // Something paused the recording (a call, the screen locking, switching apps, the camera muting, or the phone
  // stalling). The half-recorded eye is thrown away and that eye is lined up again; the other eye's recording stays.
  const interrupt = useCallback(
    (reason: string) => {
      const eyeNow = recordingRef.current?.eye ?? eyeRef.current;
      recordingRef.current = null;
      stopWatchdog();
      clearTimers();
      setFlashNow(null);
      setNotice(reason);
      if (streamRef.current) enterAlign(eyeNow);
      else {
        phaseRef.current = "intro";
        setPhase("intro");
      }
    },
    [clearTimers, enterAlign, setFlashNow, stopWatchdog],
  );

  // The flash runs on its own timers, separate from the camera loop, so a slow frame can't delay it. Each change is
  // written straight to the overlay, and the time of the next paint is kept as when it was actually shown.
  const startRecording = useCallback(() => {
    const start = performance.now();
    const stim = EYE_PROTOCOL.stimuli[0];
    recordingRef.current = { start, eye: eyeRef.current, rec: { samples: [], haze: [] } };
    flashTimesRef.current = { on: null, off: null };
    lastFrameAtRef.current = start;
    setProgress(0);
    setNotice(null);
    phaseRef.current = "recording";
    setPhase("recording");
    const at = (seconds: number, fn: () => void) => timersRef.current.push(window.setTimeout(fn, Math.max(0, start + seconds * 1000 - performance.now())));
    at(stim.onset, () => {
      setFlashNow(stim.color);
      requestAnimationFrame((t) => {
        flashTimesRef.current.on = Math.max(0, (t - start) / 1000);
        if (debug) console.info(`[iris] flash painted at ${flashTimesRef.current.on.toFixed(3)} s (asked for ${stim.onset} s), clock ${t.toFixed(1)} ms`);
      });
    });
    at(stim.offset, () => {
      setFlashNow(null);
      requestAnimationFrame((t) => {
        flashTimesRef.current.off = Math.max(0, (t - start) / 1000);
        if (debug) console.info(`[iris] flash removed at ${flashTimesRef.current.off.toFixed(3)} s (asked for ${stim.offset} s), clock ${t.toFixed(1)} ms`);
      });
    });
    at(EYE_PROTOCOL.duration, () => finishRef.current());
    stopWatchdog();
    watchdogRef.current = window.setInterval(() => {
      if (phaseRef.current === "recording" && performance.now() - lastFrameAtRef.current > STALL_MS)
        interrupt(`The recording was interrupted, so let's do your ${eyeRef.current} eye again. Keep Iris open and hold still until it finishes.`);
    }, 200);
  }, [debug, interrupt, setFlashNow, stopWatchdog]);

  const startCountdown = useCallback(() => {
    if (phaseRef.current !== "align") return;
    clearTimers();
    phaseRef.current = "countdown";
    setPhase("countdown");
    setCountdown(3);
    document.documentElement.requestFullscreen?.().catch(() => {});
    say("Hold still. Look at the dot.");
    [2, 1].forEach((n, i) => timersRef.current.push(window.setTimeout(() => setCountdown(n), (i + 1) * 1000)));
    timersRef.current.push(window.setTimeout(() => startRecording(), 3000));
  }, [clearTimers, say, startRecording]);

  const faceRef = useRef(new Throttled<NormalizedLandmark[] | undefined>(FACE_REUSE_MS, FACE_MAX_GAP_MS));

  const scheduleFrame = useCallback(() => {
    const video = videoRef.current as VideoWithFrames | null;
    if (!video || !streamRef.current || loopRef.current) return;
    // requestVideoFrameCallback runs once per new camera frame, with the camera's own frame number and capture
    // time. Where it's missing, the display-refresh loop skips frames the camera hasn't replaced yet.
    if (video.requestVideoFrameCallback) {
      const id = video.requestVideoFrameCallback((now, meta) => {
        loopRef.current = null;
        frameRef.current({ now, meta });
      });
      loopRef.current = { kind: "vfc", id };
    } else {
      const id = requestAnimationFrame((now) => {
        loopRef.current = null;
        frameRef.current({ now });
      });
      loopRef.current = { kind: "raf", id };
    }
  }, []);

  const failFrames = useCallback(
    (e: unknown) => {
      console.error("scan frame failed", e);
      const errs = errorsRef.current;
      errs.count++;
      errs.good = 0;
      if (phaseRef.current === "recording" || phaseRef.current === "countdown") interrupt("Something went wrong while measuring, so let's redo this eye.");
      // One restart on the CPU (the GPU path is the usual cause on older phones); after that, stop and say so.
      if (!errs.restarted && delegateRef.current === "GPU") {
        errs.restarted = true;
        const old = landmarkerRef.current;
        landmarkerRef.current = null;
        old?.close();
        void (async () => {
          try {
            const vision = await import("@mediapipe/tasks-vision");
            const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
            landmarkerRef.current = (
              await createWithFallback(FACE_LANDMARKER_MODEL_URLS.slice(), (url) =>
                vision.FaceLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: url, delegate: "CPU" }, runningMode: "VIDEO", numFaces: 1 }),
              )
            ).model;
            delegateRef.current = "CPU";
            scheduleFrame();
          } catch (err) {
            console.error("tracker restart failed", err);
            stopCamera();
            phaseRef.current = "intro";
            setPhase("intro");
            setError("The eye tracker stopped working on this phone. Close other apps and try again.");
          }
        })();
        return false;
      }
      if (errs.count >= 3) {
        stopCamera();
        phaseRef.current = "intro";
        setPhase("intro");
        setError("The eye tracker stopped working on this phone. Close other apps and try again.");
        return false;
      }
      return true;
    },
    [interrupt, scheduleFrame, stopCamera],
  );

  function processFrame(video: HTMLVideoElement, landmarker: FaceLandmarker, now: number, meta?: VideoFrameMeta): boolean {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      // Without requestVideoFrameCallback, the same camera frame can come round several times on a fast screen.
      if (!meta) {
        const media = video.currentTime;
        if (media === lastMediaRef.current) return true;
        lastMediaRef.current = media;
      }
      const frameId = meta?.presentedFrames ?? ++frameIdRef.current;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      let ts = meta?.captureTime && meta.captureTime > 0 && meta.captureTime <= now + 50 ? meta.captureTime : now;
      if (ts <= lastTsRef.current) ts = lastTsRef.current + 1;
      lastTsRef.current = ts;
      lastFrameAtRef.current = performance.now();
      const errs = errorsRef.current;
      if (++errs.good >= ERROR_RESET_FRAMES) errs.count = 0;
      const current = phaseRef.current;
      // The face model is the slowest step (10 ms on a fast phone, 150 ms or more without a GPU) and the iris
      // tracker can follow a locked eye on its own, so the model runs on a time budget and not while recording.
      const lm = current === "recording" ? faceRef.current.last(ts) : faceRef.current.run(ts, () => landmarker.detectForVideo(video, ts).faceLandmarks?.[0]);
      const targetEye = recordingRef.current?.eye ?? eyeRef.current;
      const targetSide = IMAGE_SIDE[targetEye];
      const has = !!lm && lm.length >= 478;
      const src = frameSource(video);
      const target =
        current === "recording" || current === "align" || current === "countdown"
          ? trackerRef.current.track(src, {
              model: has ? landmarkIris(lm, targetSide, vw, vh) : null,
              face: has ? faceEye(lm, targetSide, vw, vh) : null,
              avoid: has ? landmarkIris(lm, IMAGE_SIDE[OTHER_EYE[targetEye]], vw, vh) : null,
              ring: ringSearch(vw, vh, overlayRef.current),
              ts,
              recording: current !== "align",
            })
          : null;

      const rec = recordingRef.current;
      if (current === "recording" && rec) {
        const t = (ts - rec.start) / 1000;
        const { on, off } = flashTimesRef.current;
        const lit = on !== null && t >= on && (off === null || t < off);
        if (frameCountRef.current++ % 3 === 0) setProgress(Math.min(1, t / EYE_PROTOCOL.duration));
        if (t >= 0 && t < EYE_PROTOCOL.duration) recordFrame(rec, t, target, targetSide, frameId, lit);
      } else if (current === "align") {
        const otherSide = IMAGE_SIDE[OTHER_EYE[targetEye]];
        const other = has ? readEye(src, landmarkIris(lm, otherSide, vw, vh), faceEye(lm, otherSide, vw, vh), false) : null;
        const second = targetEye !== EYE_ORDER[0];
        const match = second ? (firstEyeRef.current?.irisR ?? null) : null;
        const checks = frameChecks(target, match, { w: vw, h: vh });
        const steady = steadyRef.current.update(ts / 1000, target);
        const sharp = stableRef.current.update(ts / 1000, target) && checks.sharp;
        const otherVisible = !!other && other.ear >= 0.15 && Number.isFinite(other.pupilR) && other.contrast >= CLOSE_UP.minContrast && other.coverage >= CLOSE_UP.minCoverage;
        otherSeenRef.current = otherVisible ? otherSeenRef.current + 1 : 0;
        trackRef.current.push(sharp);
        if (trackRef.current.length > TRACK_WINDOW) trackRef.current.shift();
        if (sharp && target) {
          const mm = (target.pupilR / target.irisR) * IRIS_DIAMETER_MM;
          pupilMmRef.current = pupilMmRef.current === null ? mm : pupilMmRef.current * 0.8 + mm * 0.2;
        }

        const lightLevel = target?.light ?? null;
        screenRef.current = nextScreenLight(screenRef.current, lightLevel, second);

        const irisR = target?.irisR ?? 0;
        const size = irisWindow(vw, vh);
        const nearEnough = match ? match * (1 - MATCH_DISTANCE) : size.min;
        const next: Align = {
          found: !!target,
          centered: !!target && inRing(target, vw, vh, overlayRef.current),
          distance: checks.distance,
          matching: match !== null,
          pupilUnseen: false,
          closeness: Math.min(1, Math.max(0, (irisR - size.far) / (nearEnough - size.far))),
          open: checks.open,
          sharp,
          covered: otherSeenRef.current < CLOSE_UP.uncoveredFrames,
          steady,
          pupilMm: null,
          tracking: trackRef.current.filter(Boolean).length / Math.max(1, trackRef.current.length),
          hold: 0,
          light: lightLevel === null ? null : lightLevel < LIGHT.dark ? "dark" : lightLevel > LIGHT.bright ? "bright" : "ok",
          screen: screenRef.current,
        };
        if (next.tracking >= 0.5) next.pupilMm = pupilMmRef.current;
        else if (next.tracking === 0) pupilMmRef.current = null;
        const good = holdRef.current.update(ts / 1000, next);
        next.pupilUnseen = holdRef.current.pupilUnseen();
        if (target && next.centered && next.distance === "ok" && next.open && next.sharp && next.steady) {
          const score = target.contrast * target.coverage;
          const kept = eyePhotosRef.current[targetEye];
          if ((!kept || score > kept.score) && ts - (kept?.at ?? 0) > 200) {
            const canvas = captureEyePhoto(video, target.cx, target.cy, target.eyeWidth * 1.1);
            if (canvas) eyePhotosRef.current[targetEye] = { canvas, score, at: ts };
          }
        }
        next.hold = holdRef.current.progress;
        drawOverlay(target, other, good, vw, vh);
        if (debug && frameCountRef.current % 2 === 0) drawDebug(debugRef.current, target);
        if (++frameCountRef.current % 3 === 0 || good !== (align.hold > 0)) {
          setAlign(next);
          setScreen(screenRef.current);
        }
        if (holdRef.current.done) startCountdown();
      }
    }
    return true;
  }

  // Read through frameRef by the camera loop, so it always sees the latest state.
  const frame = ({ now, meta }: { now: number; meta?: VideoFrameMeta }) => {
    const video = videoRef.current;
    const landmarker = landmarkerRef.current;
    if (!video || !streamRef.current) return;
    if (!landmarker) return; // a tracker restart reschedules the loop when it's ready
    let keepGoing = true;
    try {
      keepGoing = processFrame(video, landmarker, now, meta);
    } catch (e) {
      keepGoing = failFrames(e);
    }
    if (keepGoing) scheduleFrame();
  };

  useEffect(() => {
    frameRef.current = frame;
  });

  const requestWakeLock = useCallback(() => {
    if (wakeLockRef.current || document.visibilityState !== "visible" || !navigator.wakeLock) return;
    navigator.wakeLock.request("screen").then(
      (lock) => {
        wakeLockRef.current = lock;
        lock.addEventListener("release", () => {
          if (wakeLockRef.current === lock) wakeLockRef.current = null;
        });
      },
      () => {},
    );
  }, []);

  const loadTracker = useCallback(async () => {
    if (landmarkerRef.current) return;
    const vision = await import("@mediapipe/tasks-vision");
    const fileset = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
    const { model, delegate } = await createWithFallback(FACE_LANDMARKER_MODEL_URLS, (url, d) =>
      vision.FaceLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: url, delegate: d }, runningMode: "VIDEO", numFaces: 1 }),
    );
    delegateRef.current = delegate;
    landmarkerRef.current = model;
  }, []);

  // `only` re-records one eye and keeps the other eye's recording.
  const openCamera = useCallback(
    async (only?: PersonEye) => {
      const attempt = ++attemptRef.current;
      const current = () => attemptRef.current === attempt;
      stopCamera();
      setError(null);
      setNotice(null);
      setStartup(STARTUP_IDLE);
      phaseRef.current = "loading";
      setPhase("loading");
      onlyEyeRef.current = only ?? null;
      if (only) {
        recordingsRef.current = { ...recordingsRef.current, [only]: null };
        eyePhotosRef.current = { ...eyePhotosRef.current, [only]: null };
        const kept = recordingsRef.current[OTHER_EYE[only]];
        const size = kept ? recordedIrisPx(kept, IMAGE_SIDE[OTHER_EYE[only]]) : null;
        firstEyeRef.current = only === EYE_ORDER[0] || size === null ? null : { irisR: size };
      } else {
        recordingsRef.current = { right: null, left: null };
        eyePhotosRef.current = { right: null, left: null };
        firstEyeRef.current = null;
        screenRef.current = 0;
        setScreen(0);
      }
      errorsRef.current = { count: 0, good: 0, restarted: false };
      setPhoto({ status: "none" });
      setResult(null);
      setSaveError(null);
      setQueued(false);
      setWaitingForCamera(false);
      const permissionHint = window.setTimeout(() => current() && setWaitingForCamera(true), 2500);
      const fail = (message: string) => {
        window.clearTimeout(permissionHint);
        if (!current()) return;
        stopCamera();
        setWaitingForCamera(false);
        phaseRef.current = "intro";
        setPhase("intro");
        setError(message);
      };

      if (!navigator.mediaDevices?.getUserMedia) {
        setStartup((s) => ({ ...s, camera: "error" }));
        return fail("This browser can't open the camera. Open irischecks.app in Safari or Chrome on your phone (not inside another app's browser).");
      }
      // The camera request and the tracker download run side by side and are reported separately, so a slow
      // download doesn't look like a stuck permission prompt and each has its own fix.
      const streamPromise = navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      });
      const trackerPromise = loadTracker();
      let stream: MediaStream;
      try {
        stream = await streamPromise;
      } catch (e) {
        const name = e instanceof Error ? `${e.name} ${e.message}` : String(e);
        console.error("camera request failed", e);
        setStartup((s) => ({ ...s, camera: "error" }));
        return fail(
          /NotAllowed|Permission|Security/i.test(name)
            ? "Camera access was blocked. Allow the camera for this site in your browser settings, then try again."
            : /NotFound|Overconstrained/i.test(name)
              ? "Iris couldn't find a front camera on this device."
              : /NotReadable|TrackStart|Abort/i.test(name)
                ? "Another app is using the camera. Close it, then try again."
                : "The camera couldn't start. Try again.",
        );
      }
      window.clearTimeout(permissionHint);
      // Backed out while the permission prompt was open: release the camera at once.
      if (!current()) return stream.getTracks().forEach((t) => t.stop());
      setWaitingForCamera(false);
      setStartup((s) => ({ ...s, camera: "ok" }));
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          if (streamRef.current !== stream) return;
          fail("The camera was turned off or taken by another app. Tap Start the scan to try again.");
        };
        track.onmute = () => {
          if (phaseRef.current === "recording" || phaseRef.current === "countdown")
            interrupt(`The camera paused, so let's do your ${eyeRef.current} eye again.`);
        };
      }
      try {
        await trackerPromise;
      } catch (e) {
        console.error("tracker failed to load", e);
        setStartup((s) => ({ ...s, model: "error" }));
        return fail("The eye tracker couldn't download. Check your internet connection, then try again.");
      }
      if (!current()) return;
      setStartup((s) => ({ ...s, model: "ok" }));
      await sharpenCamera(track);
      if (!current()) return;
      enterAlign(only ?? "right");
    },
    [enterAlign, interrupt, loadTracker, stopCamera],
  );

  // Once the camera view is on screen: play it, wait for the first real frame (a camera can open and still send
  // nothing), then start measuring.
  useEffect(() => {
    if (phase !== "align") return;
    const video = videoRef.current as VideoWithFrames | null;
    const stream = streamRef.current;
    if (!video || !stream || video.srcObject === stream) return;
    const attempt = attemptRef.current;
    video.srcObject = stream;
    setStartup((s) => ({ ...s, frame: "waiting" }));
    let done = false;
    const fail = (message: string) => {
      if (done || attemptRef.current !== attempt) return;
      done = true;
      setStartup((s) => ({ ...s, frame: "error" }));
      stopCamera();
      phaseRef.current = "intro";
      setPhase("intro");
      setError(message);
    };
    const firstFrame = () => {
      if (done || attemptRef.current !== attempt) return;
      done = true;
      window.clearTimeout(timer);
      setStartup((s) => ({ ...s, frame: "ok" }));
      requestWakeLock();
      lastFrameAtRef.current = performance.now();
      scheduleFrame();
    };
    const timer = window.setTimeout(
      () => fail("The camera opened but didn't send a picture. Close other apps that might be using it, then try again."),
      FIRST_FRAME_MS,
    );
    const waitForFrame = () => {
      if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(() => firstFrame());
      else {
        const check = () => (video.videoWidth > 0 && video.readyState >= 2 ? firstFrame() : !done && requestAnimationFrame(check));
        check();
      }
    };
    video.play().then(waitForFrame, (e) => {
      console.error("camera preview failed", e);
      // iOS Low Power Mode and some in-app browsers refuse autoplay until the person taps; the first frame timer
      // still runs, and the frame check starts anyway in case playback begins on its own.
      waitForFrame();
    });
    return () => window.clearTimeout(timer);
  }, [phase, requestWakeLock, scheduleFrame, stopCamera]);

  // The scan is laid out for a phone held upright (the ring, the flash band and the eye placement). Turned sideways
  // it asks to be turned back, and a recording in progress is redone for that eye.
  const sideways = useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(orientation: landscape) and (max-height: 520px)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(orientation: landscape) and (max-height: 520px)").matches,
    () => false,
  );
  useEffect(() => {
    if (sideways && (phaseRef.current === "recording" || phaseRef.current === "countdown"))
      interrupt(`The phone was turned, so let's do your ${eyeRef.current} eye again. Hold it upright.`);
  }, [sideways, interrupt]);

  // Calls, the screen locking and switching apps pause the page. A recording in progress is redone for that eye,
  // and the screen wake lock (released by the browser when hidden) is taken again on return.
  useEffect(() => {
    const onVisibility = () => {
      const active = phaseRef.current;
      if (document.visibilityState === "hidden") {
        if (active === "recording" || active === "countdown") interrupt(`The scan was paused, so let's do your ${eyeRef.current} eye again.`);
        return;
      }
      if (streamRef.current && (active === "align" || active === "countdown" || active === "recording")) {
        requestWakeLock();
        lastFrameAtRef.current = performance.now();
        scheduleFrame();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [interrupt, requestWakeLock, scheduleFrame]);

  // Stop works in every phase: it invalidates any startup still in flight, clears the flash at once, stops the
  // camera and releases the wake lock.
  const cancel = () => {
    attemptRef.current++;
    recordingRef.current = null;
    onlyEyeRef.current = null;
    setFlashNow(null);
    stopCamera();
    window.speechSynthesis?.cancel();
    setWaitingForCamera(false);
    setNotice(null);
    phaseRef.current = "intro";
    setPhase("intro");
  };

  // Saving doesn't wait for the optional photo match. Each result has one submission id, so sending it again after
  // a dropped connection returns the same saved scan instead of a second copy.
  const save = async () => {
    if (!result || saved) return;
    setSaving(true);
    setSaveError(null);
    const matched = photo.status === "done";
    const body = { source: "camera", metrics: { ...result.metrics, ...(matched ? photoMetrics(photo) : {}) }, submissionId: submissionRef.current };
    const keep = () => {
      if (!queueScan(body)) return false;
      setQueued(true);
      setSaving(false);
      setSaveError("Iris's database is offline right now, so this scan is kept on this phone. It will be added to your dashboard automatically next time you open it.");
      return true;
    };
    const send = async () => {
      const token = await getToken();
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), SAVE_TIMEOUT_MS);
      try {
        return await fetch("/api/scans", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
      } finally {
        window.clearTimeout(timer);
      }
    };
    try {
      let res: Response;
      try {
        res = await send();
      } catch {
        // No reply (signal dropped or timed out). The server may have saved it; the same id makes trying again safe.
        try {
          res = await send();
        } catch {
          if (keep()) return;
          throw new Error("No connection. Check your internet and tap Save again; it won't be saved twice.");
        }
      }
      const json = (await res.json().catch(() => ({}))) as Partial<Scan> & { error?: string; code?: string };
      if (res.status === 503 && json.code === "db_unreachable" && keep()) return;
      if (!res.ok || !json.id) throw new Error(json.error || "The scan couldn't be saved.");
      if (photo.status === "loading") {
        setSaved({ id: json.id, match: "pending" });
        setSaving(false);
        return;
      }
      router.push("/dashboard");
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "The scan couldn't be saved.");
      setSaving(false);
    }
  };

  // The photo match finished after the scan was saved: add it to that same scan.
  useEffect(() => {
    if (!saved || saved.match !== "pending" || !result || photo.status !== "done") return;
    let cancelled = false;
    void (async () => {
      try {
        const token = await getToken();
        const res = await fetch(`/api/scans/${saved.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ metrics: { ...result.metrics, ...photoMetrics(photo) } }),
        });
        if (!cancelled) setSaved({ ...saved, match: res.ok ? "added" : "failed" });
      } catch {
        if (!cancelled) setSaved({ ...saved, match: "failed" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [getToken, photo, result, saved]);

  const cameraOn = phase === "align" || phase === "countdown" || phase === "recording";
  const other = OTHER_EYE[eye];
  const allButCover = align.found && align.centered && align.distance === "ok" && align.open && align.sharp && align.steady;

  return (
    <div className="min-h-[100dvh] bg-background">
      {phase === "intro" || phase === "loading" ? (
        <Intro
          consent={consent}
          onConsent={setConsent}
          onStart={() => void openCamera()}
          onCancel={cancel}
          loading={phase === "loading"}
          startup={startup}
          waitingForCamera={waitingForCamera}
          error={error}
          notice={notice}
          support={support}
        />
      ) : null}

      {phase === "results" && result ? (
        <Results result={result} photo={photo} saving={saving} saved={saved && saved.match === "pending" && photo.status === "error" ? { ...saved, match: "none" } : saved} saveError={saveError} queued={queued} onSave={save} onRetake={() => void openCamera()} onRetakeEye={(e) => void openCamera(e)} />
      ) : null}

      {cameraOn && (
        <div className="fixed inset-0 z-[60] bg-black text-white">
          <div className="absolute inset-0 -scale-x-100">
            <video ref={videoRef} playsInline muted className="h-full w-full object-cover" />
            <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full object-cover" />
          </div>
          {debug && <canvas ref={debugRef} width={PRECISION_CROP} height={PRECISION_CROP + 28} className="absolute left-3 top-16 z-[70] w-40 rounded-lg border border-white/40" />}
          <ScreenLight level={screen} />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-36 bg-gradient-to-b from-black/70 to-transparent" />
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-gradient-to-t from-black/90 to-transparent" />

          {/* Above the flash layer (z-50), inside the flash's dark top band, so Stop can always be tapped. */}
          <header className="absolute inset-x-0 top-0 z-[70] flex items-center justify-between gap-3 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <button type="button" onClick={cancel} aria-label="Stop the scan" className="flex size-12 items-center justify-center rounded-full bg-white/15 backdrop-blur">
              <X className="size-6" />
            </button>
            <EyeSteps eye={eye} />
            <button
              type="button"
              onClick={() => setVoice((v) => !v)}
              aria-label={voice ? "Turn voice guidance off" : "Turn voice guidance on"}
              className="flex size-12 items-center justify-center rounded-full bg-white/15 backdrop-blur"
            >
              {voice ? <Volume2 className="size-5" /> : <VolumeX className="size-5" />}
            </button>
          </header>

          {phase === "align" && (
            <div
              aria-hidden
              className={cn(
                "pointer-events-none absolute left-1/2 aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border-2 transition-colors",
                align.hold > 0 ? "border-emerald-300" : align.centered ? "border-white" : "border-dashed border-white/50",
              )}
              style={{ top: `${RING.y * 100}%`, width: `${RING.radius * 200}vw` }}
            />
          )}

          {phase === "align" && (
            <BottomSheet
              eyebrow={`${cap(eye)} eye · ${EYE_ORDER.indexOf(eye) + 1} of 2`}
              title={align.distance === "ok" ? `Hold still on your ${eye} eye` : align.matching ? `Same distance as your ${other} eye` : `Get close to your ${eye} eye`}
              body={
                align.matching
                  ? `Cover your ${other} eye with your hand. Hold the phone as close to your ${eye} eye as it was to your ${other} eye, so both get the same flash.`
                  : `Cover your ${other} eye with your hand. Bring the phone about 15 cm (6 in) from your ${eye} eye, until it fills the ring.`
              }
              icon={<Hand className="size-5" />}
            >
              {notice && (
                <p role="status" className="mb-3 rounded-xl bg-amber-300/15 px-3 py-2 text-sm text-amber-100 ring-1 ring-amber-200/30">
                  {notice}
                </p>
              )}
              <div>
                <div className="flex justify-between text-[11px] text-white/60">
                  <span>{align.distance === "close" ? "Too close, move back a little" : "Closer"}</span>
                  <span>{align.matching ? "Same distance" : "Close enough"}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15">
                  <div className={cn("h-full rounded-full transition-all", align.distance === "ok" ? "bg-emerald-300" : "bg-white/70")} style={{ width: `${align.closeness * 100}%` }} />
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Chip ok={align.found && align.centered} label={align.found ? `${cap(eye)} eye in the ring` : `Looking for your ${eye} eye`} />
                <Chip ok={align.distance === "ok"} label={align.distance === "close" ? "Move back a little" : align.matching ? (align.distance === "far" ? "A little closer" : "Same distance") : "Close enough"} />
                <Chip ok={align.sharp || align.pupilUnseen} label={pupilLabel(align)} />
                <Chip ok={align.open} label="Eye open" />
                <Chip ok={align.covered} label={`${cap(other)} eye covered`} />
                <Chip ok={align.steady} label="Steady" />
              </div>
              <div className="mt-3 flex items-center justify-between rounded-xl bg-white/5 px-3 py-2 text-xs tabular-nums ring-1 ring-white/10 [@media(max-height:700px)]:hidden">
                <span className="text-white/60">Pupil</span>
                <span className="font-semibold">{align.pupilMm === null ? "–" : `${align.pupilMm.toFixed(2)} mm`}</span>
                <span className="text-white/60">Tracking</span>
                <span className="font-semibold">{Math.round(align.tracking * 100)}%</span>
              </div>
              <div className="mt-3 h-1 overflow-hidden rounded-full bg-white/10" aria-label="Holding steady">
                <div className="h-full bg-emerald-300 transition-[width]" style={{ width: `${align.hold * 100}%` }} />
              </div>
              <p className="mt-2 text-center text-xs text-white/60">
                {align.hold > 0 ? "Locked on. Hold still, the flash starts by itself." : "The flash starts by itself once everything is green."}
              </p>
              {manualStart && allButCover && !align.covered && (
                <button type="button" onClick={startCountdown} className="mt-3 inline-flex h-11 w-full items-center justify-center rounded-2xl border border-white/30 text-sm font-medium">
                  My {other} eye is covered, start
                </button>
              )}
            </BottomSheet>
          )}

          {sideways && (
            <div role="alert" className="absolute inset-0 z-[65] flex flex-col items-center justify-center gap-3 bg-black/90 p-8 text-center">
              <RotateCcw className="size-8" aria-hidden />
              <p className="max-w-xs text-sm">Turn your phone upright to scan. The ring and the flash are set up for a phone held upright.</p>
            </div>
          )}

          {(phase === "countdown" || phase === "recording") && (
            <div
              ref={flashElRef}
              className="fixed inset-0 z-50 flex flex-col items-center"
              style={{ background: flash ? `linear-gradient(#000 ${FLASH_DARK_TOP * 100}%, ${STIM_BG[flash]} ${FLASH_DARK_TOP * 100}%)` : "#000" }}
            >
              {!flash && <ScreenLight level={screen} />}
              <div className="mt-[10vh] size-3 rounded-full bg-white/80" />
              {phase === "countdown" ? (
                <div className="mb-auto mt-auto text-center">
                  <p className="text-xs font-medium uppercase tracking-widest text-white/60">{cap(eye)} eye</p>
                  <p className="mt-2 text-8xl font-semibold tabular-nums">{countdown}</p>
                  <p className="mt-4 text-sm text-white/70">Look at the dot. Keep your {other} eye covered. Try not to blink.</p>
                </div>
              ) : (
                !flash && (
                  <div className="mb-16 mt-auto w-48">
                    <div className="h-1 overflow-hidden rounded-full bg-white/15">
                      <div className="h-full bg-white/70" style={{ width: `${progress * 100}%` }} />
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function drawDebug(canvas: HTMLCanvasElement | null, target: EyeReading | null) {
  const ctx = canvas?.getContext("2d");
  if (!canvas || !ctx) return;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!target) return;
  ctx.putImageData(target.crop, 0, 0);
  const ring = (c: { x: number; y: number; r: number }, color: string) => {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    ctx.stroke();
  };
  ctx.lineWidth = 1.5;
  ring(target.cropIris, target.irisFitted ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.35)");
  if (target.cropPupil) ring(target.cropPupil, "#86efac");
  ctx.fillStyle = "#fff";
  ctx.font = "12px monospace";
  const ratio = target.cropPupil ? (target.cropPupil.r / target.cropIris.r).toFixed(2) : "–";
  const haze = target.haze === null ? "–" : target.haze.toFixed(2);
  ctx.fillText(`p/i ${ratio} con ${target.contrast.toFixed(0)} cov ${target.coverage.toFixed(2)} lt ${target.light.toFixed(0)} hz ${haze}`, 4, PRECISION_CROP + 18);
}

function landmarkIris(lm: { x: number; y: number }[], side: ImageSide, vw: number, vh: number): IrisGuess {
  const L = LANDMARKS[side];
  const c = lm[L.irisCenter];
  const r = L.iris.reduce((s, i) => s + Math.hypot((lm[i].x - c.x) * vw, (lm[i].y - c.y) * vh), 0) / L.iris.length;
  return { x: c.x * vw, y: c.y * vh, r };
}

function faceEye(lm: { x: number; y: number }[], side: ImageSide, vw: number, vh: number): FaceEye {
  const L = LANDMARKS[side];
  return {
    eyeWidth: Math.hypot((lm[L.inner].x - lm[L.outer].x) * vw, (lm[L.inner].y - lm[L.outer].y) * vh),
    ear: eyeAspectRatio(lm, L.upper, L.lower, L.inner, L.outer, vw / vh),
  };
}

function ringSearch(vw: number, vh: number, view: HTMLElement | null) {
  const sw = view?.clientWidth || vw;
  const sh = view?.clientHeight || vh;
  const scale = Math.max(sw / vw, sh / vh);
  const ringR = (sw * RING.radius) / scale;
  return {
    guess: { x: vw / 2 - (sw * RING.x - sw / 2) / scale, y: vh / 2 + (sh * RING.y - sh / 2) / scale, r: ringR * IRIS_IN_RING },
    reach: ringR,
    radii: [0.5, 0.7, 0.9, 1.1, 1.4, 1.8],
  };
}

function inRing(eye: { cx: number; cy: number }, vw: number, vh: number, view: HTMLElement | null) {
  const sw = view?.clientWidth || vw;
  const sh = view?.clientHeight || vh;
  const scale = Math.max(sw / vw, sh / vh);
  const x = sw / 2 + (vw / 2 - eye.cx) * scale;
  const y = sh / 2 + (eye.cy - vh / 2) * scale;
  return Math.hypot(x - sw * RING.x, y - sh * RING.y) <= sw * RING.radius;
}

async function sharpenCamera(track: MediaStreamTrack | undefined) {
  if (!track?.getCapabilities) return;
  const caps = track.getCapabilities() as MediaTrackCapabilities & { focusMode?: string[]; zoom?: { min: number; max: number } };
  const advanced: Record<string, unknown> = {};
  if (caps.focusMode?.includes("continuous")) advanced.focusMode = "continuous";
  if (caps.zoom && caps.zoom.max >= 1.5) advanced.zoom = Math.min(2, caps.zoom.max);
  if (!Object.keys(advanced).length) return;
  try {
    await track.applyConstraints({ advanced: [advanced as MediaTrackConstraintSet] });
  } catch {
  }
}

function ScreenLight({ level }: { level: number }) {
  if (level <= 0) return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-0"
      style={{ borderStyle: "solid", borderColor: `rgba(255,255,255,${level.toFixed(3)})`, borderWidth: `0 ${SCREEN_LIGHT.frame} ${SCREEN_LIGHT.frame}` }}
    />
  );
}

function pupilLabel(align: Align) {
  if (align.sharp) return "Pupil sharp";
  if (align.pupilUnseen) return "Pupil hard to see, going ahead";
  if (align.light === "bright") return "Too bright, dim the room";
  if (align.light === "dark" || (align.light === null && align.screen > 0))
    return align.screen >= SCREEN_LIGHT.max ? "Too dark, add soft light" : "Lighting your eye…";
  return align.found ? "Hold still, finding pupil" : "Pupil not found yet";
}

function EyeSteps({ eye }: { eye: PersonEye }) {
  const index = EYE_ORDER.indexOf(eye);
  return (
    <div className="flex items-center gap-2 text-[11px] font-medium" aria-label={`${cap(eye)} eye, ${index + 1} of 2`}>
      {EYE_ORDER.map((e, i) => (
        <span key={e} className={cn("rounded-full px-2.5 py-1 transition-colors", i === index ? "bg-white text-black" : i < index ? "bg-white/30" : "bg-white/10 text-white/60")}>
          {i < index ? "✓ " : ""}
          {cap(e)} eye
        </span>
      ))}
    </div>
  );
}

function Chip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-xs ring-1 transition-colors", ok ? "bg-white/15 ring-white/40" : "bg-white/5 text-white/60 ring-white/10")}>
      {ok ? <Check className="size-4" /> : <CircleDashed className="size-4" />}
      {label}
    </div>
  );
}

function BottomSheet({ eyebrow, title, body, icon, children }: { eyebrow: string; title: string; body: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="absolute inset-x-3 bottom-3 max-h-[62dvh] overflow-y-auto rounded-3xl border border-white/10 bg-black/60 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] backdrop-blur-xl [@media(max-height:700px)]:p-3">
      <p className="text-[11px] font-medium uppercase tracking-widest text-white/60">{eyebrow}</p>
      <h2 className="mt-1 flex items-center gap-2 text-xl font-semibold">
        {icon}
        {title}
      </h2>
      <p className="mt-1 text-sm text-white/70 [@media(max-height:700px)]:hidden">{body}</p>
      <div className="mt-4 [@media(max-height:700px)]:mt-2">{children}</div>
    </div>
  );
}

function Intro({
  consent,
  onConsent,
  onStart,
  onCancel,
  loading,
  startup,
  waitingForCamera,
  error,
  notice,
  support,
}: {
  support: CameraSupport;
  consent: boolean;
  onConsent: (v: boolean) => void;
  onStart: () => void;
  onCancel: () => void;
  loading: boolean;
  startup: Startup;
  waitingForCamera: boolean;
  error: string | null;
  notice: string | null;
}) {
  return (
    <main className="mx-auto max-w-xl px-5 pb-16 pt-6">
      <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Dashboard
      </Link>
      <h1 className="mt-6 flex items-center gap-3 text-3xl font-bold tracking-tight">
        Pupil reflex test <span className="rounded-full border px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">Experimental</span>
      </h1>
      <p className="mt-2 text-muted-foreground">About 30 seconds, one eye at a time. Your screen flashes once for each eye, then you get your three results.</p>
      <p className="mt-3 rounded-2xl border p-3 text-sm text-muted-foreground">
        Measuring the pupil with an ordinary phone camera is hard, especially with dark eyes. When Iris can&apos;t measure clearly, it says
        &quot;unclear&quot; rather than guess. For a description of how the eye looks, use the{" "}
        <Link href="/dashboard/eye-check" className="font-medium text-foreground underline underline-offset-4">
          eye photo check
        </Link>{" "}
        instead.
      </p>

      <ol className="mt-6 space-y-3">
        {SCAN_STEPS.map((s, i) => (
          <li key={s.title} className="flex gap-3 rounded-2xl border bg-card p-4">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-sm font-semibold text-background">{i + 1}</span>
            <div>
              <p className="font-medium">{s.title}</p>
              <p className="text-sm text-muted-foreground">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-6 rounded-2xl border p-4 text-sm">
        <p className="font-medium">Before you start</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>Turn your screen brightness all the way up and use a softly lit room, not a dark one. If the camera needs more light, the screen lights your eye.</li>
          <li>Take off glasses. Contact lenses are fine.</li>
          <li>You&apos;ll hold the phone close, about 15 cm (6 in) from one eye, while your hand covers the other.</li>
          <li>Rest your elbow on a table so the phone stays steady.</li>
        </ul>
      </div>

      <div role="note" className="mt-6 flex gap-3 rounded-2xl border-2 border-foreground p-4 text-sm">
        <AlertTriangle aria-hidden className="mt-0.5 size-5 shrink-0" />
        <p>
          <strong>Flashing light.</strong> Don&apos;t use this test if flashing lights have ever caused you a seizure, migraine or fainting, or if your eye
          is painful or injured.
        </p>
      </div>

      <label className="mt-6 flex items-start gap-3 text-sm">
        <input type="checkbox" checked={consent} onChange={(e) => onConsent(e.target.checked)} className="mt-0.5 size-4 accent-foreground" />
        <span className="text-muted-foreground">
          I understand Iris is a student research prototype, not a medical test. The screen flashes bright light twice, close to my eyes, so I won&apos;t use
          it if flashing lights affect me. Video stays on my phone; only the numbers are saved.
        </span>
      </label>

      {(error || notice) && (
        <p role="alert" className="mt-4 rounded-2xl border border-foreground/40 px-4 py-3 text-sm">
          {error ?? notice}
        </p>
      )}

      {!support.ok && <SupportNotice support={support} />}

      {loading ? (
        <div className="mt-6 rounded-2xl border p-4" role="status" aria-live="polite">
          <ul className="space-y-2 text-sm">
            <StartupStep status={startup.camera} label={waitingForCamera && startup.camera === "waiting" ? "Waiting for you to allow the camera" : "Camera permission"} />
            <StartupStep status={startup.model} label="Downloading the eye tracker" />
            <StartupStep status={startup.frame} label="First picture from the camera" />
          </ul>
          {waitingForCamera && startup.camera === "waiting" && (
            <p className="mt-3 text-sm text-muted-foreground">Your browser is asking to use the camera. Choose Allow to carry on.</p>
          )}
          <button type="button" onClick={onCancel} className="mt-4 inline-flex h-12 w-full items-center justify-center rounded-2xl border text-sm font-medium hover:bg-accent">
            Cancel
          </button>
        </div>
      ) : (
        <button
          type="button"
          disabled={!consent || (!support.ok && support.reason !== "in_app")}
          onClick={onStart}
          className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          <Camera className="size-4" /> {error ? "Try again" : !support.ok ? "Try anyway" : "Open camera"}
        </button>
      )}
    </main>
  );
}

function StartupStep({ status, label }: { status: StepStatus; label: string }) {
  return (
    <li className="flex items-center gap-2">
      {status === "ok" ? (
        <CheckCircle2 aria-hidden className="size-4 text-emerald-600 dark:text-emerald-400" />
      ) : status === "error" ? (
        <X aria-hidden className="size-4 text-red-600 dark:text-red-400" />
      ) : (
        <Loader2 aria-hidden className="size-4 animate-spin text-muted-foreground" />
      )}
      <span>
        {label}
        <span className="sr-only">{status === "ok" ? ": done" : status === "error" ? ": failed" : ": in progress"}</span>
      </span>
    </li>
  );
}

function Results({
  result,
  photo,
  saving,
  saved,
  saveError,
  queued,
  onSave,
  onRetake,
  onRetakeEye,
}: {
  result: CameraScanResult;
  photo: PhotoState;
  saving: boolean;
  saved: { id: string; match: "pending" | "added" | "failed" | "none" } | null;
  saveError: string | null;
  queued: boolean;
  onSave: () => void;
  onRetake: () => void;
  onRetakeEye: (eye: PersonEye) => void;
}) {
  const metrics = { ...result.metrics, ...photoMetrics(photo) };
  // Checks that compare the two eyes need both. An eye that wasn't measured well can be redone on its own.
  // A cloudy lens is a finding, not a bad recording, so it isn't offered for a redo.
  const missing = EYE_ORDER.filter((e) => {
    const r = result.eyes[e];
    if (!r) return true;
    const cloudy = r.haze != null && r.haze >= HAZE.borderline;
    return r.haze == null || (!r.usable && !cloudy);
  });
  const statuses = rateScan(metrics);
  const scanLike = { ...statuses } as Pick<Scan, "diabetes_status" | "glaucoma_status" | "cataract_status">;
  const summary = overallSummary(CHECK_VIEWS.map((c) => c.statusOf(scanLike as Scan)));
  return (
    <main className="mx-auto max-w-3xl px-5 pb-16 pt-6">
      <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Dashboard
      </Link>
      <h1 className="mt-6 text-3xl font-bold tracking-tight">Your three results</h1>
      <p className="mt-2 text-muted-foreground">From this camera scan. Save it to see how your checks change over time.</p>

      <section aria-live="polite" className="mt-6 rounded-2xl border bg-card p-4">
        <h2 className="font-semibold">{summary.title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{summary.body}</p>
      </section>

      {missing.length > 0 && missing.length < 2 && (
        <section className="mt-3 rounded-2xl border p-4">
          <h2 className="font-semibold">Your {missing[0]} eye wasn&apos;t measured clearly</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            The checks that compare both eyes stay unclear until it is. You can redo just that eye; your {OTHER_EYE[missing[0]]} eye&apos;s results are kept.
          </p>
          <button
            type="button"
            onClick={() => onRetakeEye(missing[0])}
            className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-sm font-medium hover:bg-accent"
          >
            <RotateCcw className="size-4" /> Redo my {missing[0]} eye
          </button>
        </section>
      )}

      <div className="mt-6 grid gap-3 md:grid-cols-3">
        {CHECK_VIEWS.map((c) => {
          const status = c.statusOf(scanLike as Scan);
          return (
          <article key={c.id} className="flex flex-col rounded-2xl border bg-card p-4">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 items-center justify-center rounded-lg bg-foreground text-background">
                <c.icon className="size-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold leading-tight">{c.name}</h2>
                <p className="truncate text-[11px] text-muted-foreground">{c.signal}</p>
              </div>
            </div>
            <div className="mt-3">
              <StatusBadge status={status} />
            </div>
            <p className="mt-3 text-sm">{statusMeaning(status, c.nextStep)}</p>
            <dl className="mt-4 space-y-1 border-t pt-3 text-xs">
              {c.details(metrics).map((d) => (
                <div key={d.label} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{d.label}</dt>
                  <dd className="font-medium tabular-nums">{status === "unclear" ? "–" : d.value}</dd>
                </div>
              ))}
            </dl>
            <p className="pt-1 text-[11px] text-muted-foreground">{usualRange(c.metric)}</p>
            <p className="mt-auto pt-3 text-[11px] text-muted-foreground">If flagged: {c.nextStep}</p>
          </article>
          );
        })}
      </div>

      <PhotoMatch photo={photo} />

      {result.warnings.length > 0 && (
        <div className="mt-4 rounded-2xl border border-dashed p-4 text-sm">
          <p className="font-medium">About this recording</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
            {result.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {saveError && (
        <p role="alert" className="mt-4 rounded-2xl border border-foreground/40 px-4 py-3 text-sm">
          {saveError}
        </p>
      )}
      {saved && (
        <div role="status" className="mt-4 rounded-2xl border px-4 py-3 text-sm">
          <p className="font-medium">Saved to your dashboard.</p>
          <p className="mt-1 text-muted-foreground">
            {saved.match === "pending"
              ? "The photo match is still running. It will be added to this scan when it finishes."
              : saved.match === "added"
                ? "The photo match has been added to this scan."
                : saved.match === "failed"
                  ? "The photo match couldn't be added to the saved scan. It's still shown here."
                  : "The photo match didn't finish, so it isn't part of this scan."}
          </p>
          <Link href="/dashboard" className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl bg-foreground text-sm font-semibold text-background">
            Go to my dashboard
          </Link>
        </div>
      )}

      <p className="mt-6 text-xs text-muted-foreground">
        Saving keeps these eye measurements, which are health information, in your account. Only you can see them, and you can delete them at any
        time. No images are saved.
      </p>

      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={onSave}
          disabled={saving || queued || !!saved}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground sm:flex-1 text-sm font-semibold text-background transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />} {saved ? "Saved" : queued ? "Kept on this phone" : photo.status === "loading" ? "Save now (photo match still running)" : "Save to my dashboard"}
        </button>
        <button type="button" onClick={onRetake} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border sm:flex-1 text-sm font-medium hover:bg-accent">
          <RotateCcw className="size-4" /> Scan again
        </button>
      </div>

      <p className="mt-8 text-center text-xs text-muted-foreground">
        Iris is a student research prototype, not a medical device. It can&apos;t diagnose or rule out diabetic retinopathy, glaucoma or cataracts, and its
        cut-offs are provisional. Only the numbers are saved, never images.
      </p>
    </main>
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const id = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => {
        window.clearTimeout(id);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(id);
        reject(e);
      },
    );
  });
}

const PHOTO_METRIC: Record<PhotoCondition, keyof ScanMetrics> = {
  cataract: "photoCataract",
  conjunctivitis: "photoConjunctivitis",
  uveitis: "photoUveitis",
  eyelid: "photoEyelid",
};

function photoMetrics(photo: PhotoState): ScanMetrics {
  if (photo.status !== "done") return {};
  const eyes = Object.values(photo.data.eyes).filter((e) => e?.usable);
  if (eyes.length === 0) return {};
  const out: ScanMetrics = {};
  for (const c of Object.keys(PHOTO_METRIC) as PhotoCondition[]) {
    out[PHOTO_METRIC[c]] = Math.round(Math.max(...eyes.map((e) => e!.probs[c])) * 1000) / 1000;
  }
  return out;
}
