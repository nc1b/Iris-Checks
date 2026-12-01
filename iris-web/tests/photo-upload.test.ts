import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_UPLOAD_BYTES, photoParts } from "@/lib/eye-upload";
import { readPhotoForm } from "@/lib/server/photo-form";

const jpeg = (bytes: number) => new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
const post = (form: FormData) => new Request("http://x/api/eye-check", { method: "POST", body: form });

describe("one byte budget for the whole photo upload", () => {
  it("sends the brightened copy only when both fit", () => {
    assert.ok(photoParts(jpeg(1_000_000), jpeg(1_000_000))!.enhanced);
    assert.equal(photoParts(jpeg(2_000_000), jpeg(1_500_000))!.enhanced, null);
    assert.equal(photoParts(jpeg(MAX_UPLOAD_BYTES + 1), null), null);
  });
  it("accepts a binary photo with symptoms", async () => {
    const form = new FormData();
    form.append("image", jpeg(5000), "eye.jpg");
    form.append("symptoms", JSON.stringify({ eye: "left" }));
    const r = await readPhotoForm(post(form));
    assert.ok(!(r instanceof Response));
    assert.match(r.image, /^data:image\/jpeg;base64,/);
    assert.equal(r.enhanced, undefined);
    assert.deepEqual(r.symptoms, { eye: "left" });
  });
  it("refuses a request whose photos together go over the budget", async () => {
    const form = new FormData();
    form.append("image", jpeg(2_000_000), "eye.jpg");
    form.append("enhanced", jpeg(1_500_000), "eye2.jpg");
    const r = await readPhotoForm(post(form));
    assert.ok(r instanceof Response);
    assert.equal(r.status, 413);
  });
  it("refuses something that isn't a photo", async () => {
    const form = new FormData();
    form.append("image", new Blob(["hi"], { type: "text/plain" }), "x.txt");
    const r = await readPhotoForm(post(form));
    assert.ok(r instanceof Response);
    assert.equal(r.status, 400);
  });
});
