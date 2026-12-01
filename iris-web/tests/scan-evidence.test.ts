import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyse, type Sample } from "@/lib/analysis";
import { combineEyes, EYE_PROTOCOL, recordedProtocol, type EyeRecording } from "@/lib/camera-scan";
import { rateCataract } from "@/lib/scan-rating";

const stim = EYE_PROTOCOL.stimuli[0];

// A pupil that starts shrinking `lat` seconds after the flash, sampled at `fps` distinct camera frames.
function recording({ fps = 30, lat = 0.25, amp = 0.3, onset = stim.onset, drop = (() => false) as (t: number) => boolean, repeat = 1 } = {}) {
  const samples: Sample[] = [];
  let frame = 0;
  for (let t = 0; t < EYE_PROTOCOL.duration; t += 1 / fps) {
    frame++;
    if (drop(t)) continue;
    const a = t - onset - lat;
    const r = 0.45 * (1 - (a > 0 ? amp * (1 - Math.exp(-Math.min(a, 1) / 0.25)) : 0));
    const lit = t >= onset && t < onset + (stim.offset - stim.onset);
    for (let k = 0; k < repeat; k++)
      samples.push({ t: t + k * 0.004, frame, open: true, light: lit ? 180 : 100, right: { pupilPx: r * 40, irisPx: 40, contrast: 50 } });
  }
  return samples;
}

describe("each camera frame counts once", () => {
  it("doesn't let a fast screen turn 24 camera frames into a passing recording", () => {
    const twice = recording({ fps: 4, repeat: 2 });
    const a = analyse(twice, EYE_PROTOCOL);
    assert.ok(a.quality.reasons.some((r) => /too few frames/.test(r)), a.quality.reasons.join(" | "));
  });
  it("still accepts a normal 30 fps recording", () => {
    const a = analyse(recording(), EYE_PROTOCOL);
    assert.equal(a.quality.ok, true, a.quality.reasons.join(" | "));
    assert.ok(a.metrics.latency !== null && Math.abs(a.metrics.latency - 0.25) < 0.08);
  });
});

describe("reaction timing needs footage around the flash", () => {
  it("leaves delay and speed unclear when the camera missed the moment the flash started", () => {
    const a = analyse(recording({ drop: (t) => t > stim.onset - 0.05 && t < stim.onset + 0.3 }), EYE_PROTOCOL);
    assert.equal(a.metrics.latency, null);
    assert.equal(a.metrics.velocity, null);
    assert.ok(a.quality.timingReason);
    assert.ok(a.metrics.amplitude !== null, "how far the pupil shrank is still measured");
  });
  it("says why in the results", () => {
    const rec: EyeRecording = { samples: recording({ drop: (t) => t > stim.onset - 0.05 && t < stim.onset + 0.3 }), haze: Array(30).fill(0.01) };
    const { warnings, metrics } = combineEyes({ right: rec, left: null });
    assert.equal(metrics.latency, undefined);
    assert.ok(warnings.some((w) => /missed frames right around the flash/.test(w)));
  });
});

describe("the response is timed from when the flash was really shown", () => {
  it("uses the painted flash time, not the requested one", () => {
    const late = 0.3;
    const rec: EyeRecording = { samples: recording({ onset: stim.onset + late }), haze: [], flash: { on: stim.onset + late, off: stim.offset + late } };
    assert.equal(recordedProtocol(rec).stimuli[0].onset, stim.onset + late);
    const { metrics } = combineEyes({ right: rec, left: null });
    assert.ok(metrics.latency !== undefined && Math.abs(metrics.latency - 0.25) < 0.08, `latency ${metrics.latency}`);
  });
});

describe("each eye's evidence stays its own", () => {
  it("reports capture quality per eye", () => {
    const good: EyeRecording = { samples: recording(), haze: Array(30).fill(0.01) };
    // Every frame is recorded; on most of this eye's frames the pupil wasn't found.
    const poor: EyeRecording = { samples: recording().map((s, i) => (i % 3 ? { t: s.t, frame: s.frame, open: s.open } : s)), haze: [] };
    const { metrics } = combineEyes({ right: good, left: poor });
    assert.ok(metrics.validFractionRight! > 0.9);
    assert.ok(metrics.validFractionLeft! < 0.5);
  });
  it("doesn't call the lens clear from a photo score alone", () => {
    assert.equal(rateCataract({ photoCataract: 0.01 }), "unclear");
    assert.equal(rateCataract({ photoCataract: 0.01, hazeLeft: 0.02, hazeRight: 0.03 }), "typical");
    assert.equal(rateCataract({ hazeLeft: 0.02 }), "unclear", "one eye can't clear both");
  });
});
