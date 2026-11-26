import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { analyse, seenOnset, type Sample } from "@/lib/analysis";
import { CLOSE_UP, EYE_PROTOCOL, frameChecks, irisWindow, LineUpHold, MIN_IRIS_PX, PupilStability, Steadiness, Throttled } from "@/lib/camera-scan";
import type { EyeReading } from "@/lib/eye-tracker";

const reading = (cx: number, irisR: number, pupilR = irisR * 0.4) => ({ cx, cy: 100, irisR, pupilR, contrast: 40, coverage: 0.9, ear: 0.3 }) as EyeReading;

describe("close-up distance scales with the camera", () => {
  it("asks for the same distance on a 720p and a 1080p camera", () => {
    const hd = irisWindow(1080, 1920);
    const sd = irisWindow(720, 1280);
    assert.equal(hd.min, CLOSE_UP.minIrisPx);
    assert.ok(Math.abs(sd.min / hd.min - 720 / 1080) < 0.01);
  });
  it("never lets the iris get too small to time the pupil", () => {
    assert.equal(irisWindow(360, 640).min, MIN_IRIS_PX);
  });
  it("calls a 720p eye at 15 cm close enough", () => {
    assert.equal(frameChecks(reading(0, 31), null, { w: 720, h: 1280 }).distance, "ok");
    assert.equal(frameChecks(reading(0, 31)).distance, "ok");
    assert.equal(frameChecks(reading(0, 20), null, { w: 1080, h: 1920 }).distance, "far");
  });
});

describe("reaction delay is timed from when the camera sees the flash", () => {
  const stim = EYE_PROTOCOL.stimuli[0];
  const lag = 0.15;
  const samples: Sample[] = [];
  for (let t = 0; t < EYE_PROTOCOL.duration; t += 1 / 30) {
    const seen = t - lag;
    const lit = seen >= stim.onset && seen < stim.offset;
    const a = seen - stim.onset - 0.25;
    const r = 0.45 * (1 - (a > 0 ? 0.3 * (1 - Math.exp(-Math.min(a, 1) / 0.25)) * (seen > stim.offset + 0.25 ? Math.exp(-(seen - stim.offset - 0.25)) : 1) : 0));
    samples.push({ t, open: true, light: lit ? 180 : 100, left: { pupilPx: r * 40, irisPx: 40, contrast: 50 } });
  }
  it("finds the frame where the light jumped", () => {
    assert.ok(Math.abs(seenOnset(samples, stim) - (stim.onset + lag)) < 0.05);
  });
  it("doesn't count the camera's delay as a slow pupil", () => {
    const latency = analyse(samples, EYE_PROTOCOL).metrics.latency!;
    assert.ok(Math.abs(latency - 0.25) < 0.08, `latency ${latency}`);
  });
  it("falls back to the requested time without a visible flash", () => {
    assert.equal(seenOnset(samples.map((s) => ({ ...s, light: 100 })), stim), stim.onset);
  });
});

describe("lining up works on slow phones", () => {
  const run = (fps: number, seconds: number, step: (t: number) => boolean) => {
    let last = false;
    for (let t = 0; t < seconds; t += 1 / fps) last = step(t);
    return last;
  };
  it("finds the pupil steady at 7 frames per second", () => {
    const s = new PupilStability();
    assert.equal(run(7, 2, (t) => s.update(t, reading(100, 40))), true);
  });
  it("finds the eye steady at 7 frames per second", () => {
    const s = new Steadiness();
    assert.equal(run(7, 2, (t) => s.update(t, reading(100, 40))), true);
  });
  it("holds for the same time at 10 and 30 frames per second", () => {
    for (const fps of [10, 30]) {
      const hold = new LineUpHold();
      const f = { found: true, centered: true, distance: "ok" as const, open: true, sharp: true, steady: true, covered: true };
      let doneAt = Infinity;
      for (let t = 0; t < 3 && doneAt === Infinity; t += 1 / fps) {
        hold.update(t, f);
        if (hold.done) doneAt = t;
      }
      assert.ok(Math.abs(doneAt - CLOSE_UP.holdSeconds) < 0.15, `${fps} fps done at ${doneAt}`);
    }
  });
});

describe("slow steps run on a time budget", () => {
  it("reuses the last result until its cost has passed twice over", () => {
    const t = new Throttled<number>(700, 500);
    let calls = 0;
    const slow = () => {
      calls++;
      const end = performance.now() + 20;
      while (performance.now() < end);
      return calls;
    };
    t.run(0, slow);
    assert.equal(t.run(10, slow), 1);
    assert.equal(t.run(100, slow), 2);
    assert.equal(t.last(100 + 600), 2);
    assert.equal(t.last(100 + 700), undefined);
  });
});
