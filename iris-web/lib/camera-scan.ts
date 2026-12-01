import { analyse, type Analysis, type Protocol, type Sample } from "@/lib/analysis";
import type { ScanMetrics } from "@/lib/dashboard-types";
import type { EyeReading } from "@/lib/eye-tracker";
import { IRIS_DIAMETER_MM } from "@/lib/reference";
import { HAZE, MIN_VALID_FRACTION } from "@/lib/scan-rating";

export type PersonEye = "left" | "right";
export type ImageSide = "left" | "right";

export const EYE_ORDER: PersonEye[] = ["right", "left"];
export const OTHER_EYE: Record<PersonEye, PersonEye> = { right: "left", left: "right" };

export const IMAGE_SIDE: Record<PersonEye, ImageSide> = { right: "left", left: "right" };

export const EYE_PROTOCOL: Protocol = {
  id: "standard",
  name: "One eye",
  duration: 6,
  stimuli: [{ onset: 2.0, offset: 3.0, color: "white" }],
};

export const CLOSE_UP = {
  minIrisPx: 26,
  maxIrisPx: 95,
  minContrast: 14,
  minCoverage: 0.45,
  uncoveredFrames: 6,
  maxJump: 0.3,
  maxDrift: 0.15,
  holdSeconds: 0.8,
  pupilWaitSeconds: 2.5,
};

export const LIGHT = { dark: 70, target: 115, bright: 250 };

export const SCREEN_LIGHT = { max: 0.75, step: 0.015, frame: "9vw" };

export const FLASH_DARK_TOP = 0.13;

export const PRECISION_CROP = 192;

export const HAZE_SCALE = { dark: 20, white: 180 };

function luma(data: Uint8ClampedArray, i: number) {
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
}

export function measureHaze(img: ImageData, pupilRadiusPx: number): number | null {
  const { width, height, data } = img;
  if (!Number.isFinite(pupilRadiusPx) || pupilRadiusPx < 2) return null;
  const cx = width / 2;
  const cy = height / 2;
  const r = pupilRadiusPx * 0.7;
  const values: number[] = [];
  for (let y = Math.floor(cy - r); y <= Math.ceil(cy + r); y++) {
    for (let x = Math.floor(cx - r); x <= Math.ceil(cx + r); x++) {
      if (x < 0 || y < 0 || x >= width || y >= height || Math.hypot(x - cx, y - cy) > r) continue;
      values.push(luma(data, (y * width + x) * 4));
    }
  }
  if (values.length < 12) return null;
  values.sort((a, b) => a - b);
  const mid = values[values.length >> 1];
  const spread = values.map((v) => Math.abs(v - mid)).sort((a, b) => a - b)[values.length >> 1] || 1;
  const kept = values.filter((v) => v <= mid + 3 * spread || v < 120);
  const level = kept[Math.floor(kept.length * 0.25)];
  return Math.min(1, Math.max(0, (level - HAZE_SCALE.dark) / (HAZE_SCALE.white - HAZE_SCALE.dark)));
}

export function findGlint(img: ImageData, irisRadiusPx: number): { x: number; y: number } | null {
  const { width, height, data } = img;
  const cx = width / 2;
  const cy = height / 2;
  let max = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.hypot(x - cx, y - cy) > irisRadiusPx * 0.9) continue;
      const v = luma(data, (y * width + x) * 4);
      if (v > max) max = v;
    }
  }
  if (max < 200) return null;
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.hypot(x - cx, y - cy) > irisRadiusPx * 0.9) continue;
      if (luma(data, (y * width + x) * 4) >= max - 12) {
        sx += x;
        sy += y;
        n++;
      }
    }
  }
  if (n === 0 || n > irisRadiusPx * irisRadiusPx * 0.5) return null;
  return { x: sx / n, y: sy / n };
}

export type EyeRecording = {
  samples: Sample[];
  haze: number[];
  screen?: number;
  // When the flash was actually painted, in seconds from the start of the recording. The requested times are
  // what the protocol says; a busy phone can paint the flash later, and the response is timed from the real one.
  flash?: { on: number | null; off: number | null };
};

export function recordedProtocol(rec: EyeRecording): Protocol {
  const stim = EYE_PROTOCOL.stimuli[0];
  const on = rec.flash?.on;
  if (on === null || on === undefined || !Number.isFinite(on)) return EYE_PROTOCOL;
  const off = rec.flash?.off ?? on + (stim.offset - stim.onset);
  return { ...EYE_PROTOCOL, stimuli: [{ ...stim, onset: on, offset: Math.max(on + 0.1, off) }] };
}

const MIN_SAMPLE_CONTRAST = 8;

export const OPEN_EAR = 0.18;

export function nextScreenLight(level: number, light: number | null, hold = false) {
  if (hold) return light === null || light < LIGHT.dark ? Math.min(SCREEN_LIGHT.max, level + SCREEN_LIGHT.step) : level;
  if (light === null || light < LIGHT.target) return Math.min(SCREEN_LIGHT.max, level + SCREEN_LIGHT.step);
  if (light > LIGHT.target * 1.8) return Math.max(0, level - SCREEN_LIGHT.step);
  return level;
}

export const MATCH_DISTANCE = 0.1;

// CLOSE_UP's iris sizes are for a 1080p camera. Phones give 720p, 1080p or more, and the eye should be the
// same distance from the phone whatever the camera, so the sizes scale with the frame's short side. Below
// MIN_IRIS_PX the pupil is too few pixels to time its reflex, whatever the camera.
export const MIN_IRIS_PX = 16;
export const REFERENCE_SHORT_SIDE = 1080;

export function irisWindow(frameW: number, frameH: number) {
  const k = Math.min(frameW, frameH) / REFERENCE_SHORT_SIDE || 1;
  const min = Math.max(MIN_IRIS_PX, CLOSE_UP.minIrisPx * k);
  return { min, max: Math.max(min * 2.5, CLOSE_UP.maxIrisPx * k), far: min * (11 / CLOSE_UP.minIrisPx) };
}

export function frameChecks(target: EyeReading | null, match: number | null = null, frame: { w: number; h: number } = { w: REFERENCE_SHORT_SIDE, h: REFERENCE_SHORT_SIDE }) {
  const size = irisWindow(frame.w, frame.h);
  const min = match ? Math.max(size.min, match * (1 - MATCH_DISTANCE)) : size.min;
  const max = match ? Math.min(size.max, match * (1 + MATCH_DISTANCE)) : size.max;
  return {
    sharp: !!target && Number.isFinite(target.pupilR) && target.contrast >= CLOSE_UP.minContrast && target.coverage >= CLOSE_UP.minCoverage,
    distance: !target ? null : target.irisR < min ? ("far" as const) : target.irisR > max ? ("close" as const) : ("ok" as const),
    open: (target?.ear ?? 0) > OPEN_EAR,
  };
}

export class Steadiness {
  private history: { t: number; x: number; y: number }[] = [];

  reset() {
    this.history = [];
  }

  update(t: number, target: EyeReading | null) {
    if (!target) {
      this.history = [];
      return false;
    }
    const h = this.history;
    h.push({ t, x: target.cx, y: target.cy });
    // About 0.4 s of positions, stretched up to 1.2 s on slow phones so there are at least four to compare.
    while (h.length > 1 && t - h[0].t > 0.4 && (h.length > 4 || t - h[0].t > 1.2)) h.shift();
    if (h.length < 4) return false;
    const older = h.slice(0, h.length >> 1);
    const newer = h.slice(h.length >> 1);
    const avg = (ps: { x: number; y: number }[]) => ({ x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length });
    const a = avg(older);
    const b = avg(newer);
    const prev = h[h.length - 2];
    const jump = Math.hypot(target.cx - prev.x, target.cy - prev.y) / target.irisR;
    const drift = Math.hypot(b.x - a.x, b.y - a.y) / target.irisR;
    return jump <= CLOSE_UP.maxJump && drift <= CLOSE_UP.maxDrift;
  }
}

// Runs a slow step at most about a third of the time: after a run that took d ms, it waits 2d (up to maxGap)
// before running again, and hands back the last result in between while it is younger than reuse ms.
export class Throttled<T> {
  private value: T | undefined;
  private at = -Infinity;
  private gap = 0;
  private readonly reuse: number;
  private readonly maxGap: number;

  constructor(reuse: number, maxGap: number) {
    this.reuse = reuse;
    this.maxGap = maxGap;
  }

  reset() {
    this.value = undefined;
    this.at = -Infinity;
    this.gap = 0;
  }

  last(now: number): T | undefined {
    return now - this.at < this.reuse ? this.value : undefined;
  }

  run(now: number, step: () => T): T | undefined {
    if (now - this.at < this.gap) return this.last(now);
    const started = performance.now();
    this.value = step();
    this.at = now;
    this.gap = Math.min(this.maxGap, (performance.now() - started) * 2);
    return this.value;
  }
}

// The window holds at least 0.6 s of readings, stretching up to 1.5 s on slow phones so it still has five.
export const PUPIL_STABLE = { window: 0.6, maxWindow: 1.5, minReadings: 5, maxSpread: 0.15 };

export class PupilStability {
  private history: { t: number; ratio: number }[] = [];

  reset() {
    this.history = [];
  }

  update(t: number, target: EyeReading | null) {
    const h = this.history;
    while (h.length && t - h[0].t > PUPIL_STABLE.window && (h.length > PUPIL_STABLE.minReadings || t - h[0].t > PUPIL_STABLE.maxWindow)) h.shift();
    if (!target || !Number.isFinite(target.pupilR) || !(target.irisR > 0)) return false;
    const ratio = target.pupilR / target.irisR;
    h.push({ t, ratio });
    if (h.length < PUPIL_STABLE.minReadings) return false;
    const mid = median(h.map((p) => p.ratio));
    return mid !== null && Math.abs(ratio - mid) <= mid * PUPIL_STABLE.maxSpread;
  }
}

export function recordedIrisPx(rec: EyeRecording, side: ImageSide) {
  return median(rec.samples.map((s) => s[side]?.irisPx ?? NaN));
}

export class LineUpHold {
  private held = 0;
  private unseen = 0;
  private last: number | null = null;

  reset() {
    this.held = 0;
    this.unseen = 0;
    this.last = null;
  }

  update(t: number, f: { found: boolean; centered: boolean; distance: "far" | "close" | "ok" | null; open: boolean; sharp: boolean; steady: boolean; covered: boolean }) {
    const dt = this.last === null ? 0 : Math.min(0.2, t - this.last);
    this.last = t;
    const ready = f.found && f.centered && f.distance === "ok" && f.open && f.steady && f.covered;
    if (ready && !f.sharp) this.unseen += dt;
    else if (!ready) this.unseen = Math.max(0, this.unseen - dt * 0.5);
    const unseen = this.pupilUnseen();
    const good = ready && (f.sharp || unseen);
    // Counted in seconds, not frames, so the hold takes as long on a 10 fps phone as on a 30 fps one.
    this.held = good ? this.held + dt : Math.max(0, this.held - dt * (unseen ? 1 : 3));
    return good;
  }

  pupilUnseen() {
    return this.unseen >= CLOSE_UP.pupilWaitSeconds;
  }

  get done() {
    return this.held >= CLOSE_UP.holdSeconds;
  }

  get progress() {
    return Math.min(1, this.held / CLOSE_UP.holdSeconds);
  }
}

export type RecordingState = { start: number; eye: PersonEye; rec: EyeRecording };

// `lit` is whether the flash was on screen when this frame was captured, from the flash scheduler. Without it the
// requested protocol times are used. `frame` is the camera's frame number, so a repeated frame isn't counted twice.
export function recordFrame(state: RecordingState, t: number, target: EyeReading | null, side: ImageSide, frame?: number, lit?: boolean) {
  const stim = lit ?? EYE_PROTOCOL.stimuli.some((s) => t >= s.onset && t < s.offset);
  const open = (target?.ear ?? 0) > OPEN_EAR;
  const sample: Sample = { t, open };
  if (frame !== undefined) sample.frame = frame;
  if (target && Number.isFinite(target.pupilR) && target.contrast >= MIN_SAMPLE_CONTRAST)
    sample[side] = { pupilPx: target.pupilR, irisPx: target.irisFitted ? target.irisR : NaN, contrast: target.contrast };
  if (target && open) sample.light = target.light;
  state.rec.samples.push(sample);
  if (!stim && target && open && target.haze !== null) state.rec.haze.push(target.haze);
}

export type EyeResult = {
  analysis: Analysis;
  usable: boolean;
  restingMm: number | null;
  haze: number | null;
};

export type CameraScanResult = {
  metrics: ScanMetrics;
  eyes: Record<PersonEye, EyeResult | null>;
  warnings: string[];
};

function median(values: number[]) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length === 0) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const MIN_HAZE_FRAMES = 20;

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function analyseEye(rec: EyeRecording | null): EyeResult | null {
  if (!rec || rec.samples.length === 0) return null;
  const analysis = analyse(rec.samples, recordedProtocol(rec));
  const haze = rec.haze.length >= MIN_HAZE_FRAMES ? median(rec.haze) : null;
  // A grey pupil (a cloudy lens) hides its own edge, so its reaction to the flash can't be timed reliably and
  // would make a healthy eye look weaker than the other. Its reflex numbers are left out; the haze still counts.
  const cloudy = haze !== null && haze >= HAZE.borderline;
  const usable = !cloudy && analysis.quality.ok && analysis.quality.validFraction >= MIN_VALID_FRACTION && analysis.perStimulus.length > 0;
  return {
    analysis,
    usable,
    restingMm: usable && analysis.metrics.restingRatio !== null ? analysis.metrics.restingRatio * IRIS_DIAMETER_MM : null,
    haze,
  };
}

export function lightCheck(rec: EyeRecording | null): "dark" | "weak-flash" | "ok" | null {
  if (!rec) return null;
  const stim = recordedProtocol(rec).stimuli[0];
  const rest = median(rec.samples.filter((s) => s.light !== undefined && s.t < stim.onset).map((s) => s.light!));
  const lit = median(rec.samples.filter((s) => s.light !== undefined && s.t >= stim.onset + 0.1 && s.t < stim.offset).map((s) => s.light!));
  if (rest === null || lit === null) return null;
  if (rest < LIGHT.dark && lit < LIGHT.dark) return "dark";
  if (lit < rest * 1.1 && lit < LIGHT.target) return "weak-flash";
  return "ok";
}

export function combineEyes(recordings: Record<PersonEye, EyeRecording | null>): CameraScanResult {
  const eyes = { right: analyseEye(recordings.right), left: analyseEye(recordings.left) };
  const usable = EYE_ORDER.map((e) => eyes[e]).filter((e): e is EyeResult => !!e?.usable);

  const metrics: ScanMetrics = {};
  const set = (key: keyof ScanMetrics, value: number | null | undefined, digits: number) => {
    if (value !== null && value !== undefined && Number.isFinite(value)) metrics[key] = round(value, digits);
  };
  const avg = (key: "restingRatio" | "amplitude" | "latency" | "velocity") => {
    const values = usable.map((e) => e.analysis.metrics[key]).filter((v): v is number => v !== null && Number.isFinite(v));
    return values.length ? mean(values) : null;
  };
  set("restingRatio", avg("restingRatio"), 3);
  set("amplitude", avg("amplitude"), 1);
  set("latency", avg("latency"), 3);
  set("velocity", avg("velocity"), 2);

  // A cloudy lens dims the light reaching the retina, so that eye reacts less, as if its nerve were weak, and its
  // grey pupil's edge is hard to trace, so its size is off. The two eyes' reactions and sizes are compared only
  // when each lens was measured clear; an unmeasured lens could hide a cataract.
  const lensClear = (e: EyeResult | null) => !!e?.usable && e.haze !== null;
  if (lensClear(eyes.left)) set("leftLitAmplitude", eyes.left!.analysis.metrics.amplitude, 1);
  if (lensClear(eyes.right)) set("rightLitAmplitude", eyes.right!.analysis.metrics.amplitude, 1);
  const sameLight = Math.abs((recordings.left?.screen ?? 0) - (recordings.right?.screen ?? 0)) <= 0.1;
  if (!sameLight) {
    delete metrics.leftLitAmplitude;
    delete metrics.rightLitAmplitude;
  }
  if (metrics.leftLitAmplitude !== undefined && metrics.rightLitAmplitude !== undefined) {
    const strong = Math.max(metrics.leftLitAmplitude, metrics.rightLitAmplitude);
    if (strong > 0) metrics.reflexBalance = round(Math.min(metrics.leftLitAmplitude, metrics.rightLitAmplitude) / strong, 3);
  }
  if (lensClear(eyes.left) && lensClear(eyes.right) && eyes.left?.restingMm != null && eyes.right?.restingMm != null) {
    set("sizeDiffMm", Math.abs(eyes.left.restingMm - eyes.right.restingMm), 2);
  }

  set("hazeLeft", eyes.left?.haze, 3);
  set("hazeRight", eyes.right?.haze, 3);

  // validFraction is the capture quality of the eyes the reflex numbers came from; each eye's own quality is kept
  // too, so one well-tracked eye doesn't make a scan look fully captured.
  const scanned = usable.length ? usable : EYE_ORDER.map((e) => eyes[e]).filter((e): e is EyeResult => !!e);
  const fractions = scanned.map((e) => e.analysis.quality.validFraction);
  set("validFraction", fractions.length ? Math.min(...fractions) : null, 2);
  set("validFractionLeft", eyes.left?.analysis.quality.validFraction, 2);
  set("validFractionRight", eyes.right?.analysis.quality.validFraction, 2);

  const warnings: string[] = [];
  for (const eye of EYE_ORDER) {
    if (!eyes[eye]) warnings.push(`Your ${eye} eye wasn't scanned.`);
    else if (!eyes[eye]!.usable && (eyes[eye]!.haze ?? 0) >= HAZE.typical)
      warnings.push(`Your ${eye} pupil looked grey rather than black, so its reaction to the flash couldn't be measured. That greyness is what the cataract check looks for.`);
    else if (!eyes[eye]!.usable) {
      const reasons = eyes[eye]!.analysis.quality.reasons;
      warnings.push(
        `Your ${eye} eye: ${reasons[0] ?? "Iris couldn't track the pupil clearly through the flash."} Hold the phone close and steady, in a dimmer room, and try not to blink.`,
      );
    }
  }
  for (const eye of EYE_ORDER) {
    const reason = eyes[eye]?.usable ? eyes[eye]!.analysis.quality.timingReason : null;
    if (reason) warnings.push(`Your ${eye} eye: ${reason}`);
  }
  for (const eye of EYE_ORDER) {
    const light = lightCheck(recordings[eye]);
    if (light === "dark") warnings.push(`Your ${eye} eye was too dark for the camera. Turn your screen brightness all the way up and use a softly lit room, not a dark one.`);
    else if (light === "weak-flash")
      warnings.push(`The flash barely lit your ${eye} eye. Turn screen brightness all the way up, and turn off battery saver and auto-brightness, which can dim the screen.`);
  }
  if (!sameLight) warnings.push("Your two eyes needed different screen light, so their reactions weren't compared. Scan again in steadier, even light.");
  if (metrics.hazeLeft === undefined || metrics.hazeRight === undefined) {
    warnings.push("Iris didn't get a clear view of both pupils, so the cataract check may be unclear.");
  }
  return { metrics, eyes, warnings };
}
