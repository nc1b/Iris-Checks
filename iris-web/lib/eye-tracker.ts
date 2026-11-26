import { findGlint, PRECISION_CROP } from "./camera-scan";
import { findIris, type GreyFrame, type IrisFound, type IrisGuess } from "./eye-search";
import { fitEye, whiteIsBounded, type Circle } from "./pupil-fit";

export type FrameSource = {
  width: number;
  height: number;
  grey(): GreyFrame | null;
  crop(cx: number, cy: number, half: number, size: number): ImageData | null;
};

export type FaceEye = {
  eyeWidth: number;
  ear: number;
};

export type EyeReading = {
  eyeWidth: number;
  cx: number;
  cy: number;
  irisR: number;
  irisFitted: boolean;
  pupilR: number;
  contrast: number;
  coverage: number;
  light: number;
  ear: number;
  haze: number | null;
  polarity: 1 | -1 | 0;
  crop: ImageData;
  cropIris: Circle;
  cropPupil: Circle | null;
  pupilCropPx: number;
  glint: { x: number; y: number } | null;
};

export const SCAN_CROP_SPAN = 1.5;

export function readEye(src: FrameSource, iris: IrisGuess, face: FaceEye | null, withGlint = true, sizeTolerance?: number): EyeReading | null {
  const { x: cx, y: cy, r: irisR } = iris;
  if (!Number.isFinite(irisR) || irisR < 3) return null;
  const half = irisR * SCAN_CROP_SPAN;
  const crop = src.crop(cx, cy, half, PRECISION_CROP);
  if (!crop) return null;
  const k = (half * 2) / PRECISION_CROP;
  const mid = PRECISION_CROP / 2;
  const guess = { x: mid, y: mid, r: mid / SCAN_CROP_SPAN };
  const fit = fitEye(crop, guess, sizeTolerance);
  const ci = fit.iris ?? guess;
  const glint = withGlint ? findGlint(crop, ci.r) : null;
  return {
    eyeWidth: face ? face.eyeWidth : irisR * 5.2,
    cx: cx + (ci.x - mid) * k,
    cy: cy + (ci.y - mid) * k,
    irisR: ci.r * k,
    irisFitted: !!fit.iris,
    pupilR: fit.pupil ? fit.pupil.r * k : NaN,
    contrast: fit.contrast,
    coverage: fit.coverage,
    light: fit.light,
    ear: face ? face.ear : fit.iris || fit.pupil ? 0.3 : 0,
    haze: fit.haze,
    polarity: fit.polarity,
    crop,
    cropIris: ci,
    cropPupil: fit.pupil,
    pupilCropPx: fit.pupil ? fit.pupil.r : NaN,
    glint: glint && { x: cx + (glint.x - mid) * k, y: cy + (glint.y - mid) * k },
  };
}

// A dark iris next to dark lashes, or the whole eye opening against brighter skin, can look like an iris to the
// quick search. A real iris has the white of the eye beside it, so before locking on, a candidate must show it.
const WHITE_SPAN = 2.8;
const WHITE_CROP = 160;

export function hasWhiteBeside(src: FrameSource, c: IrisGuess) {
  const half = c.r * WHITE_SPAN;
  const img = src.crop(c.x, c.y, half, WHITE_CROP);
  if (!img) return false;
  const k = WHITE_CROP / (2 * half);
  return whiteIsBounded(img, { x: WHITE_CROP / 2, y: WHITE_CROP / 2, r: c.r * k });
}

export const LOCK_MS = 1500;
const ROUGH_LOCK_MS = 400;
const RECORDING_SIZE_TOLERANCE = 0.12;
const HOLD_LOST_MS = 600;
const FACE_REACH = 5;
const MODEL_SIZE_TOLERANCE = 0.35;

type Lock = IrisFound & { at: number; fitted: boolean };

export class EyeTracker {
  private lock: Lock | null = null;
  private fittedAt = 0;

  reset() {
    this.lock = null;
    this.fittedAt = 0;
  }

  track(
    src: FrameSource,
    {
      model,
      face,
      ring,
      ts,
      recording,
      avoid = null,
    }: {
      model: IrisGuess | null;
      face: FaceEye | null;
      avoid?: IrisGuess | null;
      ring: { guess: IrisGuess; reach: number; radii: number[] };
      ts: number;
      recording: boolean;
    },
  ): EyeReading | null {
    const faceSeen = model && model.r >= 3 ? model : null;
    const onFace = (c: IrisGuess) => {
      if (!faceSeen) return true;
      const d = Math.hypot(c.x - faceSeen.x, c.y - faceSeen.y);
      if (d > Math.max(faceSeen.r * FACE_REACH, face?.eyeWidth ?? 0)) return false;
      return !avoid || d <= Math.hypot(c.x - avoid.x, c.y - avoid.y);
    };
    // The face model's iris is close to the true size and place, so when it is seen, a candidate that is much
    // bigger or off to one side (the whole eye opening, or the lid) is not the iris.
    const likeModel = (c: IrisGuess) =>
      !faceSeen || (Math.abs(c.r / faceSeen.r - 1) <= MODEL_SIZE_TOLERANCE && Math.hypot(c.x - faceSeen.x, c.y - faceSeen.y) <= faceSeen.r * 0.6);
    const lock = this.lock && onFace(this.lock) ? this.lock : null;
    const lost = recording && !!lock?.fitted && ts - this.fittedAt > HOLD_LOST_MS;
    const fresh = lock && !lost && ts - lock.at < (lock.fitted ? LOCK_MS : ROUGH_LOCK_MS) ? lock : null;
    const faceFor = (c: IrisGuess) => (model && Math.hypot(model.x - c.x, model.y - c.y) < c.r * 0.8 ? face : null);
    const hold = recording && fresh ? fresh.r : null;
    const tolerance = hold ? RECORDING_SIZE_TOLERANCE : undefined;
    const keep = (reading: EyeReading, score: number) => {
      this.fittedAt = ts;
      this.lock = { x: reading.cx, y: reading.cy, r: hold ? hold * 0.8 + reading.irisR * 0.2 : reading.irisR, score, at: ts, fitted: true };
      return reading;
    };

    let atLock: EyeReading | null = null;
    if (fresh?.fitted) {
      atLock = readEye(src, fresh, faceFor(fresh), !recording, tolerance ?? 0.2);
      if (atLock?.irisFitted) return keep(atLock, fresh.score);
    }

    const grey = src.grey();
    const searches: { guess: IrisGuess; reach: number; radii?: number[] }[] = [];
    if (model && model.r >= 3) searches.push({ guess: model, reach: model.r * 1.5 });
    if (fresh) searches.push({ guess: fresh, reach: fresh.r * (recording ? 0.6 : 1.2), radii: fresh.fitted ? [0.9, 0.95, 1, 1.05, 1.1] : undefined });
    if (!fresh?.fitted) searches.push(ring);
    const candidates: IrisFound[] = [];
    if (grey) {
      for (const s of searches) {
        const f = findIris(grey, s.guess, s.reach, s.radii);
        if (f && onFace(f) && !candidates.some((c) => Math.hypot(c.x - f.x, c.y - f.y) < c.r * 0.3)) candidates.push(f);
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    // The face model's own iris is always worth a precise fit: the quick search can be pulled toward dark lids.
    if (model && model.r >= 3 && !candidates.slice(0, 2).some((c) => Math.hypot(c.x - model.x, c.y - model.y) < model.r * 0.3)) candidates.splice(Math.min(2, candidates.length), 0, { ...model, score: 0 });
    let rough: { reading: EyeReading; at: IrisFound } | null = null;
    for (const c of candidates.slice(0, 3)) {
      if (fresh?.fitted && Math.hypot(c.x - fresh.x, c.y - fresh.y) > fresh.r * 0.35) continue;
      const where = hold ? { x: c.x, y: c.y, r: hold } : c;
      if (!recording && (!likeModel(where) || !hasWhiteBeside(src, where))) continue;
      const reading = readEye(src, where, faceFor(where), !recording, tolerance);
      if (reading?.irisFitted) return keep(reading, c.score);
      if (reading && !rough) rough = { reading, at: { ...where, score: c.score } };
    }

    if (fresh?.fitted) return atLock;
    if (rough) {
      this.lock = { ...rough.at, at: ts, fitted: false };
      return rough.reading;
    }
    return null;
  }
}
