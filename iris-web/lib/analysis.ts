import {
  IRIS_DIAMETER_MM,
  THRESHOLDS,
  rateMetric,
  rateReflexBalance,
  rateSizeDifference,
  type EyeDifferenceStatus,
  type MetricKey,
  type MetricStatus,
} from "./reference";

export type StimulusColor = "white" | "red" | "blue";

export type Stimulus = { onset: number; offset: number; color: StimulusColor };

export type Protocol = {
  id: "standard" | "chromatic";
  name: string;
  duration: number;
  stimuli: Stimulus[];
};

export const PROTOCOLS: Record<Protocol["id"], Protocol> = {
  standard: {
    id: "standard",
    name: "Standard (white flash)",
    duration: 7.5,
    stimuli: [{ onset: 2.0, offset: 3.0, color: "white" }],
  },
  chromatic: {
    id: "chromatic",
    name: "Experimental (red + blue light)",
    duration: 17,
    stimuli: [
      { onset: 2.0, offset: 3.0, color: "red" },
      { onset: 10.0, offset: 11.0, color: "blue" },
    ],
  },
};

export type EyeSample = { pupilPx: number; irisPx: number; contrast: number };

export type Sample = {
  t: number;
  // The camera's own frame number, when known. A fast screen can process the same camera frame more than once,
  // and a repeated frame is not a new observation of the pupil.
  frame?: number;
  left?: EyeSample;
  right?: EyeSample;
  open: boolean;
  light?: number;
};

export type StimulusMetrics = {
  color: StimulusColor;
  baseline: number;
  minimum: number;
  amplitude: number;
  latency: number | null;
  velocity: number | null;
  recovery3s: number | null;
  pipr6s: number | null;
};

export type Analysis = {
  series: { t: number; r: number }[];
  perStimulus: StimulusMetrics[];
  metrics: Record<MetricKey, number | null>;
  ratings: Record<MetricKey, MetricStatus>;
  restingPupilMm: number | null;
  netPipr: number | null;
  quality: { validFraction: number; meanContrast: number; ok: boolean; reasons: string[]; timingReason: string | null };
  verdict: "typical" | "check" | "weaker" | "retake";
  eyes: { leftMm: number | null; rightMm: number | null; sizeDiffMm: number | null; sizeStatus: EyeDifferenceStatus };
};

const FPS = 30;
const MIN_REST_CONTRAST = 18;
const MIN_FPS = 8;
const MAX_REST_SPREAD = 0.1;

// Reaction delay and speed are only reported when the camera actually saw the pupil around the flash: enough
// distinct frames just before and just after it, and no long hole near the moment it starts. Otherwise the
// curve there would be drawn by interpolation, not measured.
export const ONSET_COVERAGE = { before: 6, after: 5, afterWindow: 0.6, gapFrom: -0.3, gapTo: 0.8, maxGap: 0.2 };

export function distinctFrames(samples: Sample[]): Sample[] {
  const seen = new Set<number>();
  return samples.filter((s) => {
    if (s.frame === undefined) return true;
    if (seen.has(s.frame)) return false;
    seen.add(s.frame);
    return true;
  });
}

export function onsetCoverage(times: number[], onset: number): string | null {
  const C = ONSET_COVERAGE;
  const before = times.filter((t) => t >= onset - 1.0 && t < onset).length;
  const after = times.filter((t) => t >= onset && t <= onset + C.afterWindow).length;
  const near = [onset + C.gapFrom, ...times.filter((t) => t > onset + C.gapFrom && t < onset + C.gapTo), onset + C.gapTo];
  let gap = 0;
  for (let i = 1; i < near.length; i++) gap = Math.max(gap, near[i] - near[i - 1]);
  if (before < C.before || after < C.after || gap > C.maxGap)
    return "The camera missed frames right around the flash, so the reaction delay and speed couldn't be timed. Hold the phone steady, close other apps, and try again.";
  return null;
}

function median(values: number[]) {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function eyeRatios(samples: Sample[], eye: "left" | "right") {
  const iris = samples.map((s) => s[eye]?.irisPx ?? NaN);
  const irisMedian = median(iris);
  const contrastMedian = median(samples.map((s) => (s[eye] && Number.isFinite(s[eye]!.pupilPx) ? s[eye]!.contrast : NaN)));
  return samples.map((s, i) => {
    const e = s[eye];
    if (!s.open || !e || !Number.isFinite(e.pupilPx)) return NaN;
    if (Number.isFinite(contrastMedian) && e.contrast < contrastMedian * 0.45) return NaN;
    const local = median(iris.slice(Math.max(0, i - 7), i + 8));
    const size = Number.isFinite(local) ? local : irisMedian;
    if (!Number.isFinite(size)) return NaN;
    const r = e.pupilPx / size;
    return r > 0.08 && r < 0.92 ? r : NaN;
  });
}

function resample(points: { t: number; r: number }[], duration: number) {
  const out: { t: number; r: number }[] = [];
  if (points.length < 2) return out;
  let j = 0;
  for (let k = 0; k <= duration * FPS; k++) {
    const t = k / FPS;
    while (j < points.length - 2 && points[j + 1].t < t) j++;
    const a = points[j];
    const b = points[j + 1];
    if (t < points[0].t || t > points[points.length - 1].t) continue;
    if (b.t - a.t > 0.4) continue;
    const f = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
    out.push({ t, r: a.r + f * (b.r - a.r) });
  }
  return out;
}

function smooth(series: { t: number; r: number }[]) {
  const med = series.map((p, i) => {
    const w = series.slice(Math.max(0, i - 2), i + 3).map((q) => q.r);
    return { t: p.t, r: median(w) };
  });
  return med.map((p, i) => {
    const w = med.slice(Math.max(0, i - 1), i + 2);
    return { t: p.t, r: w.reduce((s, q) => s + q.r, 0) / w.length };
  });
}

function valueAt(series: { t: number; r: number }[], t: number) {
  let best: { t: number; r: number } | null = null;
  for (const p of series) {
    if (Math.abs(p.t - t) <= 0.1 && (!best || Math.abs(p.t - t) < Math.abs(best.t - t))) best = p;
  }
  return best ? best.r : null;
}

// The app asks for the flash at s.onset, but the screen shows it a frame or two later, and the camera then
// takes a phone-dependent 50–250 ms to deliver that frame. Sample times are when frames arrive, so the pupil's
// delay is timed from the first frame where the camera saw the eye brighten. Without a clear jump in
// brightness, the requested onset is used.
export function seenOnset(samples: Sample[], s: Stimulus): number {
  const lightIn = (a: number, b: number) => samples.filter((p) => p.light !== undefined && p.t >= a && p.t < b).map((p) => p.light!);
  const before = median(lightIn(s.onset - 0.8, s.onset));
  const during = median(lightIn(s.onset + 0.35, s.offset));
  if (!Number.isFinite(before) || !Number.isFinite(during) || during - before < Math.max(6, before * 0.08)) return s.onset;
  const half = before + (during - before) / 2;
  const seen = samples.find((p) => p.light !== undefined && p.t >= s.onset && p.t <= s.onset + 0.4 && p.light >= half);
  return seen ? seen.t : s.onset;
}

function analyseStimulus(series: { t: number; r: number }[], stimulus: Stimulus, seen = stimulus.onset): StimulusMetrics | null {
  const s = { ...stimulus, onset: seen, offset: stimulus.offset + (seen - stimulus.onset) };
  const baseline = median(series.filter((p) => p.t >= s.onset - 1.0 && p.t < s.onset).map((p) => p.r));
  const window = series.filter((p) => p.t >= s.onset && p.t <= s.onset + 2.2);
  if (!Number.isFinite(baseline) || window.length < 10) return null;

  let minP = window[0];
  for (const p of window) if (p.r < minP.r) minP = p;
  const amplitude = Math.max(0, ((baseline - minP.r) / baseline) * 100);

  const early = series.filter((p) => p.t >= s.onset && p.t <= s.onset + 0.5).length;
  const sawStart = early >= 0.5 * FPS * 0.6;
  let latency: number | null = null;
  const drop = baseline - minP.r;
  if (drop > 0 && sawStart) {
    const start = window.find((p) => p.r < baseline - 0.1 * drop && p.t <= minP.t);
    if (start) latency = Math.max(0, start.t - s.onset);
  }

  let velocity: number | null = null;
  const constricting = sawStart ? series.filter((p) => p.t >= s.onset && p.t <= minP.t + 0.1) : [];
  for (let i = 3; i < constricting.length - 3; i++) {
    const w = constricting.slice(i - 3, i + 4);
    if (w[w.length - 1].t - w[0].t > 0.3) continue;
    const mt = w.reduce((a, p) => a + p.t, 0) / w.length;
    const mr = w.reduce((a, p) => a + p.r, 0) / w.length;
    const num = w.reduce((a, p) => a + (p.t - mt) * (p.r - mr), 0);
    const den = w.reduce((a, p) => a + (p.t - mt) ** 2, 0);
    if (den <= 0) continue;
    const v = (-num / den) * IRIS_DIAMETER_MM;
    if (velocity === null || v > velocity) velocity = v;
  }
  if (velocity !== null) velocity = Math.max(0, velocity);

  const at3 = valueAt(series, s.offset + 3);
  const recovery3s = at3 !== null && drop > 0 ? Math.min(100, Math.max(0, ((at3 - minP.r) / drop) * 100)) : null;
  const at6 = valueAt(series, s.offset + 6);
  const pipr6s = at6 !== null ? ((baseline - at6) / baseline) * 100 : null;

  return { color: s.color, baseline, minimum: minP.r, amplitude, latency, velocity, recovery3s, pipr6s };
}

function dropOutliers(points: { t: number; r: number }[]) {
  return points.filter((p, i) => {
    const near = points.slice(Math.max(0, i - 5), i + 6).filter((q) => Math.abs(q.t - p.t) <= 0.35);
    if (near.length < 5) return true;
    const m = median(near.map((q) => q.r));
    const spread = median(near.map((q) => Math.abs(q.r - m))) * 1.4826;
    return Math.abs(p.r - m) <= 3 * spread + 0.01;
  });
}

export function analyse(allSamples: Sample[], protocol: Protocol): Analysis {
  const samples = distinctFrames(allSamples);
  const left = eyeRatios(samples, "left");
  const right = eyeRatios(samples, "right");
  const raw: { t: number; r: number }[] = [];
  samples.forEach((s, i) => {
    const vals = [left[i], right[i]].filter(Number.isFinite);
    if (vals.length) raw.push({ t: s.t, r: vals.reduce((a, b) => a + b, 0) / vals.length });
  });

  const series = smooth(resample(dropOutliers(raw), protocol.duration));
  const perStimulus = protocol.stimuli
    .map((s) => analyseStimulus(series, s, seenOnset(samples, s)))
    .filter((m): m is StimulusMetrics => m !== null);

  const main = perStimulus[0];
  const mainOnset = protocol.stimuli[0] ? seenOnset(samples, protocol.stimuli[0]) : 0;
  const timingReason = main ? onsetCoverage(raw.map((p) => p.t), mainOnset) : null;
  if (main && timingReason) {
    main.latency = null;
    main.velocity = null;
  }
  const metrics: Record<MetricKey, number | null> = {
    restingRatio: main ? main.baseline : null,
    amplitude: main ? main.amplitude : null,
    latency: main ? main.latency : null,
    velocity: main ? main.velocity : null,
  };
  const ratings = Object.fromEntries(
    THRESHOLDS.map((t) => [t.key, rateMetric(t, metrics[t.key])]),
  ) as Record<MetricKey, MetricStatus>;

  const red = perStimulus.find((m) => m.color === "red");
  const blue = perStimulus.find((m) => m.color === "blue");
  const netPipr = red && blue && red.pipr6s !== null && blue.pipr6s !== null ? blue.pipr6s - red.pipr6s : null;

  const validFraction = samples.length ? Math.min(1, raw.length / samples.length) : 0;
  const fps = samples.length / protocol.duration;
  const contrasts = samples.flatMap((s) => [s.left?.contrast, s.right?.contrast]).filter((c): c is number => c != null);
  const meanContrast = contrasts.length ? contrasts.reduce((a, b) => a + b, 0) / contrasts.length : 0;
  const between = (t: number) => !protocol.stimuli.some((st) => t >= st.onset && t < st.offset + 0.5);
  const restContrast = median(samples.filter((s) => between(s.t)).flatMap((s) => [s.left?.contrast ?? NaN, s.right?.contrast ?? NaN]));

  const firstStim = protocol.stimuli[0]?.onset ?? 0;
  const reasons: string[] = [];
  if (validFraction < 0.5) reasons.push("The pupil was only tracked in part of the recording (blinks, movement, or poor lighting).");
  if (fps < MIN_FPS) reasons.push("This phone processed too few frames to time the reflex. Close other apps and try again.");
  if (!(restContrast >= MIN_REST_CONTRAST))
    reasons.push("The pupil was hard to see against the iris (common with dark eyes). Turn your screen brightness all the way up, use a brighter room (but not sunlight), and hold the phone closer.");
  const restPoints = raw.filter((p) => p.t >= firstStim - 1.5 && p.t < firstStim).map((p) => p.r);
  const restMid = median(restPoints);
  const restSpread = median(restPoints.map((r) => Math.abs(r - restMid))) * 1.4826;
  if (restPoints.length >= 5 && restSpread > restMid * MAX_REST_SPREAD)
    reasons.push("The pupil reading jumped around before the flash, so it can't be trusted. This happens when the pupil is hard to tell apart from a dark iris.");
  if (!main) reasons.push("No clear response to the flash was recorded.");
  const ok = reasons.length === 0;

  const atypical = Object.values(ratings).filter((r) => r === "atypical").length;
  const borderline = Object.values(ratings).filter((r) => r === "borderline").length;
  let verdict: Analysis["verdict"] = "typical";
  if (!ok) verdict = "retake";
  else if (atypical >= 2 || (atypical === 1 && borderline >= 2)) verdict = "weaker";
  else if (atypical === 1 || borderline >= 2) verdict = "check";

  const firstOnset = protocol.stimuli[0]?.onset ?? 0;
  const restingMm = (ratios: number[]) => {
    const r = median(samples.map((s, i) => (s.t >= firstOnset - 1.0 && s.t < firstOnset ? ratios[i] : NaN)));
    return Number.isFinite(r) ? r * IRIS_DIAMETER_MM : null;
  };
  const leftMm = restingMm(left);
  const rightMm = restingMm(right);
  const sizeDiffMm = leftMm !== null && rightMm !== null ? Math.abs(leftMm - rightMm) : null;

  return {
    series,
    perStimulus,
    metrics,
    ratings,
    restingPupilMm: main ? main.baseline * IRIS_DIAMETER_MM : null,
    netPipr,
    quality: { validFraction, meanContrast, ok, reasons, timingReason },
    verdict,
    eyes: { leftMm, rightMm, sizeDiffMm, sizeStatus: ok ? rateSizeDifference(sizeDiffMm) : "unknown" },
  };
}

export function reflexBalance(leftLitAmplitude: number | null, rightLitAmplitude: number | null) {
  if (leftLitAmplitude === null || rightLitAmplitude === null) return { balance: null, weakerEye: null, status: rateReflexBalance(null) };
  const strong = Math.max(leftLitAmplitude, rightLitAmplitude);
  const balance = strong > 0 ? Math.min(leftLitAmplitude, rightLitAmplitude) / strong : null;
  const weakerEye: "left" | "right" | null = leftLitAmplitude === rightLitAmplitude ? null : leftLitAmplitude < rightLitAmplitude ? "left" : "right";
  return { balance, weakerEye, status: rateReflexBalance(balance) };
}

export type CurveParams = {
  base: number;
  amp: number;
  lat: number;
  tauC: number;
  tauR: number;
  sustain?: number;
};

export function idealCurve(t: number, p: CurveParams, stimuli: Stimulus[]) {
  let r = p.base;
  for (const s of stimuli) {
    const start = s.onset + p.lat;
    const end = s.offset + p.lat;
    if (t < start) continue;
    const depthAt = (x: number) => p.base * p.amp * (1 - Math.exp(-(x - start) / p.tauC));
    let d: number;
    if (t < end) d = depthAt(t);
    else {
      const d0 = depthAt(end);
      const held = d0 * (p.sustain ?? 0.15);
      d = held + (d0 - held) * Math.exp(-(t - end) / p.tauR);
    }
    r -= d;
  }
  return r;
}

export const REFERENCE_SHAPES = {
  typical: { base: 0.42, amp: 0.28, lat: 0.25, tauC: 0.35, tauR: 0.9, sustain: 0.12 } satisfies CurveParams,
  diabetesLike: { base: 0.31, amp: 0.11, lat: 0.42, tauC: 0.6, tauR: 1.4, sustain: 0.05 } satisfies CurveParams,
};
