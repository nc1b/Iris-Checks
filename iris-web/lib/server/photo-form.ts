import "server-only";
import { MAX_UPLOAD_BYTES } from "@/lib/eye-upload";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

async function asDataUrl(file: FormDataEntryValue | null): Promise<string | null> {
  if (!file || typeof file === "string" || !IMAGE_TYPES.includes(file.type)) return null;
  return `data:${file.type};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`;
}

export type PhotoForm = { image: string; enhanced?: string; symptoms: unknown };

// The photo arrives as binary form data with one size limit for everything sent, checked before it is read.
export async function readPhotoForm(request: Request): Promise<PhotoForm | Response> {
  const tooLarge = () => Response.json({ error: "That photo is too large. Please retake it." }, { status: 413 });
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_UPLOAD_BYTES + 64_000) return tooLarge();
  const form = await request.formData().catch(() => null);
  if (!form) return Response.json({ error: "Send one JPEG, PNG or WebP photo." }, { status: 400 });
  const imageFile = form.get("image");
  const enhancedFile = form.get("enhanced");
  const sizes = [imageFile, enhancedFile].reduce((n, f) => n + (f && typeof f !== "string" ? f.size : 0), 0);
  if (sizes > MAX_UPLOAD_BYTES) return tooLarge();
  const image = await asDataUrl(imageFile);
  if (!image) return Response.json({ error: "Send one JPEG, PNG or WebP photo." }, { status: 400 });
  const enhanced = (await asDataUrl(enhancedFile)) ?? undefined;
  let symptoms: unknown = {};
  try {
    symptoms = JSON.parse(String(form.get("symptoms") ?? "{}"));
  } catch {}
  return { image, enhanced, symptoms };
}
