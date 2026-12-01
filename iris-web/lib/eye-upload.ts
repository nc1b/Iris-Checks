// One byte budget for the whole photo upload (original plus the optional brightened copy), under the hosting
// limit for a request body. The brightened copy is only sent when it fits.
export const MAX_UPLOAD_BYTES = 3_000_000;
// One deadline for the whole review, upload included. The server gives up on the AI a little sooner.
export const REVIEW_DEADLINE_MS = 75_000;

export type UploadProgress = { phase: "uploading"; fraction: number } | { phase: "analysing" };

export function photoParts(blob: Blob, enhanced: Blob | null): { image: Blob; enhanced: Blob | null } | null {
  if (blob.size > MAX_UPLOAD_BYTES) return null;
  return { image: blob, enhanced: enhanced && blob.size + enhanced.size <= MAX_UPLOAD_BYTES ? enhanced : null };
}

// XMLHttpRequest rather than fetch: it reports upload progress on every browser and can be cancelled.
export function postForm(
  url: string,
  form: FormData,
  { token, signal, onProgress, timeoutMs = REVIEW_DEADLINE_MS }: { token: string | null; signal: AbortSignal; onProgress: (p: UploadProgress) => void; timeoutMs?: number },
): Promise<{ status: number; json: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.timeout = timeoutMs;
    xhr.upload.onprogress = (e) => onProgress({ phase: "uploading", fraction: e.lengthComputable && e.total ? e.loaded / e.total : 0 });
    xhr.upload.onload = () => onProgress({ phase: "analysing" });
    xhr.onload = () => {
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(xhr.responseText);
      } catch {}
      resolve({ status: xhr.status, json });
    };
    xhr.onerror = () => reject(new Error("The connection dropped. Your photo is still here, so you can try again."));
    xhr.ontimeout = () => reject(new Error("The review took too long. Your photo is still here, so you can try again."));
    xhr.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
    if (signal.aborted) return reject(new DOMException("Cancelled", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}
