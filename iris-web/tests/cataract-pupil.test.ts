import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Sample } from "@/lib/analysis";
import { combineEyes, EYE_PROTOCOL, type EyeRecording } from "@/lib/camera-scan";
import { fitEye } from "@/lib/pupil-fit";
import { HAZE } from "@/lib/scan-rating";

// A 192 px close-up crop like the one the pupil scan fits: skin, the white of the eye, a brown iris, the
// pupil, and a corneal reflection of the phone screen.
const S = 192;
const IRIS = S / 2 / 1.5;

function drawEye({ pupil, pupilRatio = 0.45, glint = 0.07, gain = 1 }: { pupil: [number, number, number]; pupilRatio?: number; glint?: number; gain?: number }) {
  const data = new Uint8ClampedArray(S * S * 4);
  const c = S / 2;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x - c;
      const dy = y - c;
      const d = Math.hypot(dx, dy);
      const u = dx / (IRIS * 2.6);
      const lid = 1 - u * u;
      const inOpening = Math.abs(u) < 1 && dy > -IRIS * 0.85 * 2 * lid * 0.5 && dy < IRIS * 0.95 * 2 * lid * 0.5;
      let rgb: [number, number, number] = [180, 130, 105];
      if (inOpening) rgb = [228, 220, 214];
      if (inOpening && d < IRIS) {
        const fibre = 1 + 0.12 * Math.sin(Math.atan2(dy, dx) * 48);
        const k = 1.25 - 0.4 * (d / IRIS);
        rgb = [92 * k * fibre, 60 * k * fibre, 38 * k * fibre];
      }
      if (inOpening && d < IRIS * pupilRatio) rgb = pupil;
      if (Math.hypot(dx - IRIS * 0.28, dy + IRIS * 0.3) < IRIS * glint) rgb = [255, 255, 255];
      const o = (y * S + x) * 4;
      data[o] = rgb[0] * gain;
      data[o + 1] = rgb[1] * gain;
      data[o + 2] = rgb[2] * gain;
      data[o + 3] = 255;
    }
  }
  return { width: S, height: S, data, colorSpace: "srgb" } as unknown as ImageData;
}

const guess = { x: S / 2, y: S / 2, r: IRIS };

describe("a grey pupil is a cloudy lens, not camera glare", () => {
  it("measures a clear black pupil as not hazy", () => {
    const fit = fitEye(drawEye({ pupil: [10, 10, 12] }), guess);
    assert.ok(fit.pupil, "pupil found");
    assert.ok(fit.haze !== null && fit.haze < HAZE.typical, `haze ${fit.haze}`);
  });
  for (const [name, grey] of [
    ["mild", [105, 104, 100]],
    ["dense", [150, 150, 146]],
  ] as const) {
    for (const gain of [1, 1.3]) {
      // Haze is only recorded between flashes (the flash saturates the white of the eye), so under the flash
      // it's enough that the pupil is still found and isn't called clear.
      it(`finds the ${name} grey pupil of a brown eye${gain > 1 ? " under the flash" : " and calls it hazy"}`, () => {
        const fit = fitEye(drawEye({ pupil: [...grey], gain }), guess);
        assert.ok(fit.pupil, "pupil found");
        if (gain === 1) assert.ok(fit.haze !== null && fit.haze >= HAZE.borderline, `haze ${fit.haze}`);
        else assert.ok(fit.haze === null || fit.haze >= HAZE.borderline, `haze ${fit.haze}`);
      });
    }
  }
  it("still ignores a large reflection of the screen on a clear pupil", () => {
    const fit = fitEye(drawEye({ pupil: [10, 10, 12], glint: 0.22, gain: 1.1 }), guess);
    assert.ok(fit.haze === null || fit.haze < HAZE.typical, `haze ${fit.haze}`);
  });
});

describe("the left-right reflex check only compares eyes with a clear lens", () => {
  const stim = EYE_PROTOCOL.stimuli[0];
  const record = (amp: number, haze: number[]): EyeRecording => {
    const samples: Sample[] = [];
    for (let t = 0; t < EYE_PROTOCOL.duration; t += 1 / 30) {
      const a = t - stim.onset - 0.25;
      const r = 0.45 * (1 - (a > 0 ? amp * (1 - Math.exp(-Math.min(a, 1) / 0.25)) * (t > stim.offset + 0.25 ? Math.exp(-(t - stim.offset - 0.25)) : 1) : 0));
      const lit = t >= stim.onset && t < stim.offset;
      samples.push({ t, open: true, light: lit ? 180 : 100, left: { pupilPx: r * 40, irisPx: 40, contrast: 50 }, right: { pupilPx: r * 40, irisPx: 40, contrast: 50 } });
    }
    return { samples, haze, screen: 0.1 };
  };
  const clear = Array(30).fill(0.01);
  it("compares two clear eyes", () => {
    const { metrics } = combineEyes({ right: record(0.3, clear), left: record(0.2, clear) });
    assert.ok(metrics.reflexBalance !== undefined);
    assert.ok(metrics.sizeDiffMm !== undefined);
  });
  it("leaves out an eye whose lens couldn't be measured, so a hidden cataract isn't read as a weak nerve", () => {
    const { metrics } = combineEyes({ right: record(0.3, clear), left: record(0.2, []) });
    assert.equal(metrics.reflexBalance, undefined);
    assert.equal(metrics.sizeDiffMm, undefined);
  });
});
