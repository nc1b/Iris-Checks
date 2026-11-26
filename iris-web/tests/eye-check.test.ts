import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cataractVerdict } from "@/lib/cataract-verdict";
import { EMPTY_SYMPTOMS, triage } from "@/lib/eye-symptoms";
import { whiteIsBounded } from "@/lib/pupil-fit";

describe("cataract verdict", () => {
  it("doesn't flag a healthy eye just because the photo match leans cataract-like", () => {
    const v = cataractVerdict("no", "yes", "no");
    assert.equal(v.level, "none");
    assert.match(v.body, /photo match leaned cataract-like/);
  });
  it("trusts the AI review when it sees a grey pupil", () => {
    assert.equal(cataractVerdict("yes", "unknown", "unknown").level, "signs");
  });
  it("calls it signs when a faint haze is backed by another check", () => {
    assert.equal(cataractVerdict("maybe", "no", "yes").level, "signs");
    assert.equal(cataractVerdict("maybe", "yes", "no").level, "signs");
    assert.equal(cataractVerdict("maybe", "no", "no").level, "possible");
  });
  it("flags a possible cloudy lens when both phone checks disagree with the AI", () => {
    assert.equal(cataractVerdict("no", "yes", "yes").level, "possible");
    assert.equal(cataractVerdict("no", "no", "yes").level, "none");
  });
  it("leans on the phone reading when the AI couldn't judge the pupil", () => {
    assert.equal(cataractVerdict("unknown", "unknown", "yes").level, "possible");
    assert.equal(cataractVerdict("unknown", "yes", "yes").level, "signs");
    assert.equal(cataractVerdict("unknown", "yes", "unknown").level, "unknown");
    assert.equal(cataractVerdict("unknown", "unknown", "no").level, "none");
  });
});

describe("triage", () => {
  it("doesn't treat an unanswered discharge question as discharge", () => {
    assert.equal(triage({ ...EMPTY_SYMPTOMS, duration: "longer" }).urgency, "routine");
    assert.equal(triage({ ...EMPTY_SYMPTOMS, discharge: "none", duration: "4_14_days" }).urgency, "routine");
  });
  it("still asks for a check when discharge lasts", () => {
    assert.equal(triage({ ...EMPTY_SYMPTOMS, discharge: "watery", duration: "4_14_days" }).urgency, "soon");
    assert.equal(triage({ ...EMPTY_SYMPTOMS, redness: true, duration: "longer" }).urgency, "soon");
  });
});

type RGB = [number, number, number];
function image(w: number, h: number, paint: (x: number, y: number) => RGB) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = paint(x, y);
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  return { width: w, height: h, data, colorSpace: "srgb" } as ImageData;
}
const SKIN: RGB = [205, 150, 120];
const SCLERA: RGB = [235, 230, 225];
const IRIS: RGB = [90, 60, 40];

describe("white of the eye check", () => {
  const c = { x: 200, y: 100, r: 30 };
  const eye = (x: number, y: number): RGB => {
    const d = Math.hypot(x - c.x, y - c.y);
    if (d < c.r) return IRIS;
    return Math.abs(y - c.y) < 25 && Math.abs(x - c.x) < c.r * 1.8 ? SCLERA : SKIN;
  };
  it("accepts an iris with a white beside it and skin beyond", () => {
    assert.equal(whiteIsBounded(image(400, 200, eye), c), true);
  });
  it("rejects a circle drawn over skin", () => {
    assert.equal(whiteIsBounded(image(400, 200, (x, y) => (Math.hypot(x - c.x, y - c.y) < c.r ? IRIS : SKIN)), c), false);
  });
  it("rejects a huge circle whose surroundings fall outside the photo", () => {
    const big = { x: 200, y: 100, r: 150 };
    const img = image(400, 200, (x, y) => (Math.hypot(x - big.x, y - big.y) < 60 ? IRIS : SKIN));
    assert.equal(whiteIsBounded(img, big), false);
  });
  it("accepts a big close-up iris when the white beside it is clearly white", () => {
    const big = { x: 150, y: 100, r: 90 };
    const img = image(300, 200, (x, y) => (Math.hypot(x - big.x, y - big.y) < big.r ? IRIS : SCLERA));
    assert.equal(whiteIsBounded(img, big), true);
  });
});
