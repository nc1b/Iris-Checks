import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { DEMO_MIN_USABLE, DEMO_SAMPLES, describeCurve } from "@/lib/demo-samples";
import { PUBLIC_PAGES } from "@/lib/site";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const DEMO_FILES = ["lib/demo-samples.ts", "components/demo/demo-walkthrough.tsx", "app/demo/page.tsx"];

describe("camera-free demo", () => {
  it("shows measurements for the clear sample and stops at inconclusive for the poor one", () => {
    const { clear, poor } = DEMO_SAMPLES;
    assert.ok(clear.quality.usableFraction >= DEMO_MIN_USABLE);
    assert.equal(clear.quality.verdict, "usable");
    assert.equal(clear.outcome.kind, "shown");
    assert.equal(clear.outcome.measures.length, 3);

    assert.ok(poor.quality.usableFraction < DEMO_MIN_USABLE);
    assert.equal(poor.quality.verdict, "too-poor");
    assert.equal(poor.outcome.kind, "inconclusive");
    assert.equal(poor.outcome.measures.length, 0, "an inconclusive sample must not show measurements");
  });

  it("is deterministic and its displayed numbers match the synthetic curve", () => {
    const { restPercent, shrinkPercent } = describeCurve(DEMO_SAMPLES.clear.frames);
    assert.equal(restPercent, 46);
    assert.ok(shrinkPercent > 10 && shrinkPercent < 30, `shrink ${shrinkPercent}%`);
    assert.match(DEMO_SAMPLES.clear.outcome.measures[1].value, new RegExp(`${shrinkPercent}%`));
    assert.ok(DEMO_SAMPLES.poor.frames.some((f) => f.ratio === null));
  });

  it("never touches the camera, the network, storage or the real scan code", () => {
    const forbidden = [
      /getUserMedia|mediaDevices|enumerateDevices/,
      /\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/,
      /localStorage|sessionStorage|indexedDB|document\.cookie/,
      /Math\.random/,
      /@\/lib\/(camera-scan|scan-rating|analysis|pupil|mediapipe|eye-upload|pending-scans|log)\b/,
      /@\/components\/scanner\//,
      /requestFullscreen|screen\.brightness|wakeLock/,
    ];
    for (const file of DEMO_FILES) {
      const src = read(file);
      for (const pattern of forbidden) assert.doesNotMatch(src, pattern, `${file} matches ${pattern}`);
    }
  });

  it("makes no diagnostic claims in the synthetic content", () => {
    const text = JSON.stringify(DEMO_SAMPLES).toLowerCase();
    // Disclaimers ("can't diagnose") are fine; condition names and verdict-like phrasing are not.
    for (const phrase of ["retinopathy", "glaucoma", "cataract", "disease", "diagnosed with", "you have", "no signs", "detected", "healthy", "normal"])
      assert.ok(!text.includes(phrase), `sample data mentions "${phrase}"`);
  });

  it("blocks the camera on /demo and is linked from the landing page", () => {
    const config = read("next.config.ts");
    assert.match(config, /source: "\/demo",\s*headers: \[\{ key: "Permissions-Policy", value: "camera=\(\)/);
    assert.match(read("app/page.tsx"), /href="\/demo"/);
    assert.ok(PUBLIC_PAGES.some((p) => p.path === "/demo"));
  });
});
