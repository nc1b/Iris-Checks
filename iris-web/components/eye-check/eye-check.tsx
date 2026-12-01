"use client";

import { useAuth } from "@clerk/nextjs";
import { AlertTriangle, ArrowLeft, Camera, Check, ChevronDown, Info, Loader2, RotateCcw, Smartphone, Users } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { SupportNotice } from "@/components/scanner/support-notice";
import { cameraSupportServer, cameraSupportSnapshot, noSubscribe } from "@/lib/browser-support";
import { PhotoMatch } from "@/components/scanner/photo-match";
import type { CapturedPhoto } from "@/lib/eye-capture";
import { photoParts, postForm, type UploadProgress } from "@/lib/eye-upload";
import { embedEyePhoto, loadEyeEmbedder, type PhotoMatchResponse } from "@/lib/eye-photo";
import type { Category, PhotoAnalysis, QualityProblem } from "@/lib/eye-check-types";
import { CLINICAL_REVIEW, EMPTY_SYMPTOMS, RED_FLAGS, triage, type Symptoms, type Triage, type Urgency } from "@/lib/eye-symptoms";
import { RETAKE, type QualityIssue } from "@/lib/photo-quality";
import { coach } from "@/lib/eye-coach";
import { cn } from "@/lib/utils";
import type { Facing } from "./eye-camera";

// The camera and its eye-finding code load only when the camera opens, not with the questions.
const EyeCamera = dynamic(() => import("./eye-camera").then((m) => m.EyeCamera), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black text-white" role="status" aria-label="Opening the camera">
      <Loader2 className="size-8 animate-spin" />
    </div>
  ),
});

function releasePhoto(photo: CapturedPhoto | null) {
  if (!photo) return;
  URL.revokeObjectURL(photo.url);
  if (photo.eyeCanvas) photo.eyeCanvas.width = photo.eyeCanvas.height = 0;
}
import { AnnotatedPhoto, cataractSignals, ConditionCard, glaucomaVerdict, PhoneFindings, type MatchState } from "./phone-findings";

type Step = "symptoms" | "camera-choice" | "camera" | "review" | "analysing" | "result";

type CheckResponse = { analysis: PhotoAnalysis; triage: Triage; model: string; latencyMs: number };

const URGENCY_ORDER: Urgency[] = ["routine", "soon", "same_day", "emergency"];
const worse = (a: Urgency, b: Urgency) => (URGENCY_ORDER.indexOf(a) >= URGENCY_ORDER.indexOf(b) ? a : b);

const CATEGORY_TEXT: Record<Category, { title: string; body: string; urgency: Urgency }> = {
  no_visible_concern: {
    title: "Nothing of concern was visible",
    body: "The parts of the eye a photo can show looked ordinary. A photo can't check eye pressure, the retina or how well you see, so keep up regular eye exams.",
    urgency: "routine",
  },
  redness: {
    title: "The white of the eye looks red",
    body: "Redness is common and often comes from irritation, dryness, allergies, rubbing or an infection such as pink eye. It usually settles in a few days. Get it checked if it hurts, affects your vision, has thick discharge or lasts more than a few days.",
    urgency: "routine",
  },
  lens_cloudiness: {
    title: "The pupil looks grey or cloudy",
    body: "A pupil that looks milky instead of black can happen when the lens inside the eye becomes cloudy, as with a cataract. Lighting can also cause this look, and only an eye exam can tell. Book a routine eye exam; go sooner if your vision changed suddenly.",
    urgency: "soon",
  },
  eyelid: {
    title: "An eyelid looks swollen, lumpy or droopy",
    body: "Eyelid bumps are often a stye or a blocked oil gland and usually go away with warm compresses. See a doctor if it is very painful, spreads, affects your vision, lasts more than two weeks, or if a lid droops suddenly.",
    urgency: "routine",
  },
  inflammation_signs: {
    title: "Redness around the coloured part of the eye",
    body: "Redness concentrated around the iris, or a hazy-looking pupil with redness, can be a sign of inflammation that needs an eye doctor promptly, especially with pain, light sensitivity or blurry vision.",
    urgency: "same_day",
  },
  angle_closure_signs: {
    title: "Possible signs of a sudden eye-pressure attack",
    body: "Redness around the coloured part of the eye, a hazy-looking front of the eye and an oddly shaped or mid-sized pupil can together be signs of acute angle-closure glaucoma, a sudden rise in eye pressure that can damage sight within hours. Go to an emergency room or an eye doctor now, especially with eye pain, headache, nausea or halos around lights.",
    urgency: "emergency",
  },
  inconclusive: {
    title: "The photo can't support a clear answer",
    body: "The photo was good enough to look at, but it doesn't show enough to describe the eye with confidence. That's not a bad result. You can retake it in brighter, even light, or see an eye doctor if you are worried.",
    urgency: "routine",
  },
};

const URGENCY_TEXT: Record<Urgency, { title: string; body: string }> = {
  emergency: { title: "Get emergency care now", body: "Go to the emergency room or call 911." },
  same_day: { title: "See a doctor today", body: "Contact an eye doctor (optometrist or ophthalmologist), urgent care, or your doctor today." },
  soon: { title: "Get it checked in the next few days", body: "Book an appointment with an eye doctor or your doctor." },
  routine: { title: "No urgent signs from your answers", body: "Keep up regular eye exams, and get checked if anything changes or worries you." },
};

const PROBLEM_TO_ISSUE: Partial<Record<QualityProblem, QualityIssue>> = {
  blur: "blur",
  too_dark: "too_dark",
  glare: "glare",
  too_far: "too_small",
  other: "low_contrast",
};
const MODEL_RETAKE: Partial<Record<QualityProblem, { title: string; fix: string }>> = {
  no_eye: { title: "No eye was found in the photo", fix: "Fit one open eye inside the oval, filling most of it, and try again." },
  eye_closed: { title: "The eye looks closed", fix: "Keep the eye wide open and look just past the phone while the photo is taken. A helper makes this easier." },
  cropped: { title: "Part of the eye is cut off", fix: "Centre the whole eye, including both corners, inside the oval." },
};

const DRAFT_KEY = "iris-eye-check-draft";
type PhotoEye = "left" | "right";
type ReviewProgress = UploadProgress | null;

function readDraft(): { symptoms: Symptoms; photoEye: PhotoEye | null } | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null");
    return d && typeof d === "object" && d.symptoms ? { symptoms: { ...EMPTY_SYMPTOMS, ...d.symptoms }, photoEye: d.photoEye === "left" || d.photoEye === "right" ? d.photoEye : null } : null;
  } catch {
    return null;
  }
}

export function EyeCheck() {
  const { isSignedIn, getToken } = useAuth();
  const [step, setStep] = useState<Step>("symptoms");
  const [symptoms, setSymptoms] = useState<Symptoms>(EMPTY_SYMPTOMS);
  const [photoEye, setPhotoEye] = useState<PhotoEye | null>(null);
  const [facing, setFacing] = useState<Facing>("environment");
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [result, setResult] = useState<CheckResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchState>({ status: "none" });
  const [progress, setProgress] = useState<ReviewProgress>(null);
  const advice = useMemo(() => triage(symptoms), [symptoms]);
  // Each photo attempt gets an id; a match or review that finishes after a retake or camera switch is ignored.
  const attemptRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const firstStep = useRef(true);
  const eye: PhotoEye | null = symptoms.eye === "left" || symptoms.eye === "right" ? symptoms.eye : photoEye;

  // Answers survive a trip to the sign-in page. sessionStorage exists only in the browser, so the saved answers
  // are read after the prerendered page has loaded rather than during render.
  useEffect(() => {
    const draft = readDraft();
    if (draft) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSymptoms(draft.symptoms);
      setPhotoEye(draft.photoEye);
      if (new URLSearchParams(window.location.search).get("step") === "camera") setStep("camera-choice");
    }
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ symptoms, photoEye }));
    } catch {}
  }, [symptoms, photoEye]);

  // Each new step moves focus and scroll to its heading, so it's never left off-screen and screen readers announce it.
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    if (step === "camera") return;
    const heading = document.querySelector<HTMLElement>("[data-step-heading]");
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [step]);

  // The optional photo-match model only loads once there's a photo it can use.
  useEffect(() => {
    if (step === "review" && photo?.quality.ok && photo.eyeCanvas) loadEyeEmbedder().catch(() => {});
  }, [step, photo]);

  useEffect(() => () => abortRef.current?.abort(), []);

  async function runMatch(p: CapturedPhoto, token: string | null, attempt: number, signal: AbortSignal) {
    if (!p.eyeCanvas || !p.quality.ok || !eye) return setMatch({ status: "none" });
    setMatch({ status: "loading" });
    try {
      const embedding = await embedEyePhoto(p.eyeCanvas);
      const res = await fetch("/api/photo-match", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ eyes: { [eye]: embedding } }),
        signal: anySignal([signal, timeoutSignal(45_000)]),
      });
      const json = (await res.json().catch(() => ({}))) as PhotoMatchResponse & { error?: string };
      if (!res.ok) throw new Error(json.error || "The photo match didn't finish.");
      if (attempt === attemptRef.current) setMatch({ status: "done", data: json });
    } catch (e) {
      if (attempt !== attemptRef.current || (e instanceof DOMException && e.name === "AbortError")) return;
      setMatch({ status: "error", error: e instanceof Error && e.name !== "TimeoutError" ? e.message : "The photo match took too long." });
    }
  }
  const eyeLabel = eye ? `${eye} eye` : "eye";

  async function analyse() {
    if (!photo) return;
    const parts = photoParts(photo.blob, photo.enhancedBlob);
    if (!parts) return setError("That photo is too large to send. Please retake it.");
    const attempt = attemptRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStep("analysing");
    setError(null);
    setProgress({ phase: "uploading", fraction: 0 });
    try {
      const token = await Promise.race([
        getToken(),
        new Promise<null>((r) => setTimeout(() => r(null), 10_000)),
        new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true })),
      ]);
      void runMatch(photo, token, attempt, controller.signal);
      const form = new FormData();
      form.append("image", parts.image, "eye.jpg");
      if (parts.enhanced) form.append("enhanced", parts.enhanced, "eye-enhanced.jpg");
      form.append("symptoms", JSON.stringify({ ...symptoms, eye: eye ?? symptoms.eye }));
      const { status, json } = await postForm("/api/eye-check", form, { token, signal: controller.signal, onProgress: setProgress });
      if (attempt !== attemptRef.current) return;
      if (status === 401) throw new Error("Please sign in to get your result. Your answers and photo choice are kept.");
      if (status < 200 || status >= 300) throw new Error((json.error as string) ?? "The photo couldn't be reviewed. Please try again.");
      setResult(json as unknown as CheckResponse);
      setStep("result");
    } catch (e) {
      if (attempt !== attemptRef.current) return;
      const cancelled = e instanceof DOMException && e.name === "AbortError";
      setError(cancelled ? "Cancelled. Your photo is still here." : e instanceof Error ? e.message : "The review didn't finish. Please try again.");
      setStep("review");
    } finally {
      if (attempt === attemptRef.current) setProgress(null);
    }
  }

  function cancelReview() {
    abortRef.current?.abort();
  }

  function retake(next?: PhotoEye) {
    attemptRef.current++;
    abortRef.current?.abort();
    releasePhoto(photo);
    setPhoto(null);
    setResult(null);
    setMatch({ status: "none" });
    setError(null);
    setProgress(null);
    if (next) setPhotoEye(next);
    setStep("camera");
  }

  function useNativeCamera() {
    fileRef.current?.click();
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const attempt = ++attemptRef.current;
    setError(null);
    try {
      const { photoFromFile } = await import("@/lib/eye-capture");
      const p = await photoFromFile(file);
      if (attempt !== attemptRef.current) return releasePhoto(p);
      releasePhoto(photo);
      setPhoto(p);
      setStep("review");
    } catch (e) {
      if (attempt !== attemptRef.current) return;
      setError(e instanceof Error ? e.message : "That photo couldn't be opened.");
      setStep(photo ? "review" : "camera-choice");
    }
  }

  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      accept="image/jpeg,image/png,image/webp,image/heic,image/heif"
      capture={facing === "user" ? "user" : "environment"}
      className="sr-only"
      tabIndex={-1}
      aria-hidden
      onChange={(e) => {
        void onFile(e.target.files?.[0]);
        e.target.value = "";
      }}
    />
  );

  if (step === "camera") {
    return (
      <>
        {fileInput}
        <EyeCamera
          facing={facing}
          eyeLabel={eyeLabel}
          avoidTorch={symptoms.lightSensitivity || symptoms.pain === "moderate"}
          onFacing={setFacing}
          onClose={() => setStep(photo ? "review" : "camera-choice")}
          onUseNative={useNativeCamera}
          onCapture={(p) => {
            attemptRef.current++;
            releasePhoto(photo);
            setPhoto(p);
            setStep("review");
          }}
        />
      </>
    );
  }

  const urgent = advice.urgency === "emergency" || advice.urgency === "same_day";

  return (
    <main className="mx-auto max-w-xl px-5 pb-16 pt-6">
      {fileInput}
      <Link href="/dashboard" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Dashboard
      </Link>
      <h1 className="mt-6 text-3xl font-bold tracking-tight">Eye photo check</h1>
      <p className="mt-2 text-muted-foreground">
        A few questions, then one close-up photo of the front of the eye. You get a plain description of what the photo shows and what to do next. This is
        education, not a diagnosis.
      </p>

      <Progress step={step} />

      {urgent && step !== "symptoms" && step !== "result" && <UrgentPanel triage={advice} />}

      {step === "symptoms" && (
        <SymptomForm symptoms={symptoms} onChange={setSymptoms} advice={advice} onNext={() => setStep("camera-choice")} />
      )}

      {step === "camera-choice" && (
        <CameraChoice
          eyeLabel={eyeLabel}
          signedIn={isSignedIn !== false}
          needsEye={symptoms.eye === "both" || symptoms.eye === ""}
          photoEye={eye}
          onEye={setPhotoEye}
          error={error}
          onBack={() => setStep("symptoms")}
          onNative={useNativeCamera}
          onPick={(f) => {
            setFacing(f);
            setError(null);
            setStep("camera");
          }}
        />
      )}

      {(step === "review" || step === "analysing") && photo && (
        <Review
          photo={photo}
          busy={step === "analysing"}
          progress={progress}
          error={error}
          onRetake={() => retake()}
          onAnalyse={analyse}
          onCancel={cancelReview}
          facing={facing}
          eye={eye}
        />
      )}

      {step === "result" && result && (
        <Result
          result={result}
          photo={photo}
          match={match}
          onRetake={() => retake()}
          other={symptoms.eye === "both" && eye ? (eye === "left" ? "right" : "left") : null}
          onOther={(e) => retake(e)}
        />
      )}

      <CanCannot />

      <p className="mt-8 text-center text-xs text-muted-foreground">
        Iris is a student research prototype, not a medical device. It can&apos;t diagnose or rule out any eye condition. {CLINICAL_REVIEW.note}
      </p>
    </main>
  );
}

function timeoutSignal(ms: number) {
  const c = new AbortController();
  setTimeout(() => c.abort(new DOMException("Timed out", "TimeoutError")), ms);
  return c.signal;
}

// AbortSignal.any isn't in every supported browser yet (Safari 17.4+), so combine signals by hand.
function anySignal(signals: AbortSignal[]) {
  const c = new AbortController();
  for (const s of signals) {
    if (s.aborted) {
      c.abort(s.reason);
      break;
    }
    s.addEventListener("abort", () => c.abort(s.reason), { once: true });
  }
  return c.signal;
}

function Progress({ step }: { step: Step }) {
  const steps = ["Questions", "Camera", "Photo", "Result"];
  const index = step === "symptoms" ? 0 : step === "camera-choice" ? 1 : step === "result" ? 3 : 2;
  return (
    <ol className="mt-6 flex gap-2" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s} className="flex-1">
          <div className={cn("h-1 rounded-full", i <= index ? "bg-foreground" : "bg-muted")} />
          <p className={cn("mt-1 text-[11px]", i === index ? "font-medium" : "text-muted-foreground")} aria-current={i === index ? "step" : undefined}>
            {s}
          </p>
        </li>
      ))}
    </ol>
  );
}

// Shown next to the answer that triggered it and again right before Continue, so it's on screen whichever way the
// person scrolls. Only the first one is announced.
function UrgentPanel({ triage: t, compact = false }: { triage: Triage; compact?: boolean }) {
  const text = URGENCY_TEXT[t.urgency];
  if (compact)
    return (
      <div className="mt-6 rounded-2xl border-2 border-foreground p-4 text-sm" data-testid="urgent-reminder">
        <p className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="size-5 shrink-0" /> {text.title}
        </p>
        <p className="mt-1 text-muted-foreground">{text.body} You don&apos;t need to finish the photo check first.</p>
        {t.urgency === "emergency" && (
          <a href="tel:911" className="mt-3 inline-flex h-12 items-center rounded-xl bg-foreground px-4 text-sm font-semibold text-background">
            Call 911
          </a>
        )}
      </div>
    );
  return (
    <section role="alert" className="mt-6 rounded-2xl border-2 border-foreground bg-foreground p-4 text-background" data-testid="urgent-panel">
      <p className="flex items-center gap-2 font-semibold">
        <AlertTriangle className="size-5 shrink-0" /> {text.title}
      </p>
      <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
        {t.reasons.map((r) => (
          <li key={r}>{r}</li>
        ))}
      </ul>
      <p className="mt-2 text-sm opacity-90">{text.body} You don&apos;t need to finish the photo check first.</p>
      {t.urgency === "emergency" && (
        <a href="tel:911" className="mt-3 inline-flex h-12 items-center rounded-xl bg-background px-4 text-sm font-semibold text-foreground">
          Call 911
        </a>
      )}
    </section>
  );
}

function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm transition-colors", checked && "border-foreground bg-accent")}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-foreground" />
      <span>{children}</span>
    </label>
  );
}

function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | "";
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="mt-5">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={value === o.value}
            onClick={() => onChange(o.value)}
            className={cn("rounded-xl border px-3 py-2 text-sm transition-colors", value === o.value ? "border-foreground bg-foreground text-background" : "hover:bg-accent")}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function SymptomForm({
  symptoms: s,
  onChange,
  advice,
  onNext,
}: {
  symptoms: Symptoms;
  onChange: (s: Symptoms) => void;
  advice: Triage;
  onNext: () => void;
}) {
  const set = <K extends keyof Symptoms>(key: K, value: Symptoms[K]) => onChange({ ...s, [key]: value });
  const toggleFlag = (id: string, on: boolean) => set("redFlags", on ? [...s.redFlags, id] : s.redFlags.filter((f) => f !== id));
  return (
    <section className="mt-6">
      <h2 className="text-lg font-semibold outline-none" data-step-heading tabIndex={-1}>
        First, is any of this happening?
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Tick anything that applies. If you tick one, you&apos;ll see what to do right away.</p>
      <div className="mt-3 space-y-2">
        {RED_FLAGS.map((f) => (
          <Toggle key={f.id} checked={s.redFlags.includes(f.id)} onChange={(v) => toggleFlag(f.id, v)}>
            {f.label}
          </Toggle>
        ))}
      </div>
      {(advice.urgency === "emergency" || advice.urgency === "same_day") && s.redFlags.length > 0 && <UrgentPanel triage={advice} />}

      <h2 className="mt-8 text-lg font-semibold">About the eye</h2>
      <Choice
        label="Which eye are you checking?"
        value={s.eye}
        onChange={(v) => set("eye", v)}
        options={[
          { value: "left", label: "Left" },
          { value: "right", label: "Right" },
          { value: "both", label: "Both (one photo at a time)" },
        ]}
      />
      <Choice
        label="Any eye pain?"
        value={s.pain}
        onChange={(v) => set("pain", v)}
        options={[
          { value: "none", label: "No" },
          { value: "mild", label: "Mild / gritty" },
          { value: "moderate", label: "Moderate or worse" },
        ]}
      />
      <Choice
        label="Any discharge?"
        value={s.discharge}
        onChange={(v) => set("discharge", v)}
        options={[
          { value: "none", label: "No" },
          { value: "watery", label: "Watery" },
          { value: "thick", label: "Thick, yellow or green" },
        ]}
      />
      <fieldset className="mt-5">
        <legend className="text-sm font-medium">Do you notice any of these?</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Toggle checked={s.redness} onChange={(v) => set("redness", v)}>
            Redness
          </Toggle>
          <Toggle checked={s.itching} onChange={(v) => set("itching", v)}>
            Itching
          </Toggle>
          <Toggle checked={s.lightSensitivity} onChange={(v) => set("lightSensitivity", v)}>
            Light hurts or bothers the eye
          </Toggle>
          <Toggle checked={s.blurry} onChange={(v) => set("blurry", v)}>
            Blurry vision that doesn&apos;t clear with blinking
          </Toggle>
        </div>
      </fieldset>
      <Choice
        label="How long has this been going on?"
        value={s.duration}
        onChange={(v) => set("duration", v)}
        options={[
          { value: "today", label: "Started today" },
          { value: "1_3_days", label: "1–3 days" },
          { value: "4_14_days", label: "4–14 days" },
          { value: "longer", label: "Longer / no symptoms" },
        ]}
      />
      <Choice
        label="Do you wear contact lenses?"
        value={s.contactLenses}
        onChange={(v) => set("contactLenses", v)}
        options={[
          { value: "no", label: "No" },
          { value: "yes", label: "Yes" },
        ]}
      />

      {advice.urgency === "soon" && (
        <div className="mt-6 rounded-2xl border p-4 text-sm" data-testid="soon-panel">
          <p className="font-medium">{URGENCY_TEXT.soon.title}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
            {advice.reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      {(advice.urgency === "emergency" || advice.urgency === "same_day") && <UrgentPanel triage={advice} compact />}

      <button
        type="button"
        onClick={onNext}
        className="mt-8 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-sm font-semibold text-background transition-opacity hover:opacity-90"
      >
        {advice.urgency === "emergency" ? "Continue to the photo anyway" : "Next: take the photo"}
      </button>
    </section>
  );
}

function CameraChoice({
  eyeLabel,
  signedIn,
  needsEye,
  photoEye,
  onEye,
  error,
  onBack,
  onNative,
  onPick,
}: {
  eyeLabel: string;
  signedIn: boolean;
  needsEye: boolean;
  photoEye: "left" | "right" | null;
  onEye: (e: "left" | "right") => void;
  error: string | null;
  onBack: () => void;
  onNative: () => void;
  onPick: (f: Facing) => void;
}) {
  // The result needs an account, so sign-in comes before the photo. The answers are kept through sign-in.
  const blocked = !signedIn || (needsEye && !photoEye);
  const support = useSyncExternalStore(noSubscribe, cameraSupportSnapshot, cameraSupportServer);
  // The live camera needs a capable browser; the phone's own camera app (file picker) works almost everywhere.
  const liveBlocked = blocked || (!support.ok && support.reason !== "in_app");
  return (
    <section className="mt-6">
      {!signedIn && (
        <div className="mb-6 rounded-2xl border-2 border-foreground p-4">
          <h2 className="text-lg font-semibold outline-none" data-step-heading tabIndex={-1}>
            Sign in to get your result
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">The photo review is for signed-in users. Your answers are kept, and you&apos;ll come straight back here.</p>
          <Link
            href={`/sign-in?next=${encodeURIComponent("/dashboard/eye-check")}`}
            className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl bg-foreground text-sm font-semibold text-background"
          >
            Sign in
          </Link>
          <Link href={`/sign-up?next=${encodeURIComponent("/dashboard/eye-check")}`} className="mt-2 block text-center text-sm underline underline-offset-4">
            Create an account
          </Link>
        </div>
      )}
      {needsEye && (
        <fieldset className="mb-6">
          <legend className="text-lg font-semibold">Which eye are you photographing now?</legend>
          <p className="mt-1 text-sm text-muted-foreground">One photo at a time. You can check the other eye after this one.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {(["left", "right"] as const).map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={photoEye === e}
                onClick={() => onEye(e)}
                className={cn("h-12 rounded-xl border text-sm font-medium", photoEye === e ? "border-foreground bg-foreground text-background" : "hover:bg-accent")}
              >
                My {e} eye
              </button>
            ))}
          </div>
        </fieldset>
      )}
      <h2 className="text-lg font-semibold outline-none" {...(signedIn ? { "data-step-heading": true, tabIndex: -1 } : {})}>
        Choose a camera
      </h2>
      {error && (
        <p role="alert" className="mt-3 rounded-2xl border border-foreground/40 px-4 py-3 text-sm">
          {error}
        </p>
      )}
      {!support.ok && <SupportNotice support={support} />}
      <button
        type="button"
        disabled={liveBlocked}
        onClick={() => onPick("environment")}
        className="mt-3 w-full rounded-2xl border-2 border-foreground p-4 text-left transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <p className="flex items-center gap-2 font-semibold">
          <Users className="size-5" /> Rear camera, with a helper
          <span className="ml-auto rounded-full bg-foreground px-2 py-0.5 text-[11px] font-medium text-background">Recommended</span>
        </p>
        <p className="mt-1 text-sm text-muted-foreground">The rear camera has more detail and can focus up close, so results are clearer.</p>
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Ask someone to hold the phone for you.</li>
          <li>Sit facing a window or a bright lamp, so the light falls on your face. Don&apos;t sit with the light behind you.</li>
          <li>Take off glasses. Look straight ahead at a point just past the phone, eye wide open.</li>
          <li>The helper holds the phone level with your {eyeLabel}, about 10–15 cm (4–6 in) away, fits the eye in the oval and taps it to focus.</li>
        </ol>
      </button>
      <button
        type="button"
        disabled={liveBlocked}
        onClick={() => onPick("user")}
        className="mt-3 w-full rounded-2xl border p-4 text-left transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <p className="flex items-center gap-2 font-semibold">
          <Smartphone className="size-5" /> Front camera, on your own
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          Works without a helper, but front cameras usually have less detail and can&apos;t focus as close, so photos are more often blurry or too small and
          results more often inconclusive.
        </p>
      </button>
      <button
        type="button"
        disabled={blocked}
        onClick={onNative}
        className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-sm font-medium hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Camera className="size-4" /> Use my phone&apos;s camera app or a saved photo
      </button>
      {needsEye && !photoEye && signedIn && <p className="mt-3 text-sm text-muted-foreground">Choose which eye first.</p>}
      <div className="mt-4 rounded-2xl bg-muted/50 p-4 text-sm text-muted-foreground">
        <p className="font-medium text-foreground">Lighting</p>
        <p className="mt-1">
          Daylight from a window is best. The flash isn&apos;t used automatically. On phones that support it you can turn the flashlight on briefly yourself,
          but room light is usually clearer and more comfortable.
        </p>
      </div>
      <button type="button" onClick={onBack} className="mt-4 min-h-12 text-sm text-muted-foreground underline underline-offset-4">
        Back to questions
      </button>
    </section>
  );
}

function issueText(issue: QualityIssue) {
  return RETAKE[issue];
}

function Review({
  photo,
  facing,
  busy,
  progress,
  error,
  eye,
  onRetake,
  onAnalyse,
  onCancel,
}: {
  photo: CapturedPhoto;
  facing: Facing;
  busy: boolean;
  progress: UploadProgress | null;
  error: string | null;
  eye: "left" | "right" | null;
  onRetake: () => void;
  onAnalyse: () => void;
  onCancel: () => void;
}) {
  const q = photo.quality;
  const advice = coach({
    facing,
    quality: q,
    steady: true,
    eye: photo.eye && { ...photo.eye.iris, openness: photo.eye.openness },
    guide: { x: 0, y: 0, w: photo.photoW, h: photo.photoH },
  });
  const tooCloseButSharp = advice.key === "back_up" && !q.issues.includes("blur");
  const ready = advice.ready || tooCloseButSharp;
  const good = q.ok && ready;
  return (
    <section className="mt-6" data-testid="review">
      <h2 className="text-lg font-semibold outline-none" data-step-heading tabIndex={-1}>
        {good ? "Photo looks good" : "Let's retake this photo"}
        {eye ? <span className="ml-2 text-sm font-normal text-muted-foreground">Your {eye} eye</span> : null}
      </h2>
      <AnnotatedPhoto photo={photo} className="mt-3" />
      <p className="mt-2 text-xs text-muted-foreground">
        {photo.cropW}×{photo.cropH} camera pixels from a {photo.frameW}×{photo.frameH} frame · {Math.round(photo.bytes / 1024)} KB. Cropped from the original
        image; nothing is enlarged.{photo.burst > 1 ? ` Sharpest of ${photo.burst} frames.` : ""}
      </p>

      {!ready && (
        <div className="mt-4 rounded-2xl border-2 border-foreground p-4 text-sm" data-testid="likely-unclear">
          <p className="font-semibold">This photo will probably come back unclear</p>
          <p className="mt-1 text-muted-foreground">{advice.text} Then retake it: the camera tells you when it&apos;s right and takes the photo itself.</p>
        </div>
      )}

      <PhoneFindings eye={photo.eye} quality={q} />

      {!q.ok && (
        <ul className="mt-4 space-y-3" data-testid="quality-issues">
          {q.issues.map((i) => (
            <li key={i} className="rounded-2xl border p-4 text-sm">
              <p className="font-medium">{issueText(i).title}</p>
              <p className="mt-1 text-muted-foreground">{issueText(i).fix}</p>
            </li>
          ))}
          {q.issues.includes("too_small") && facing === "user" && (
            <li className="rounded-2xl border p-4 text-sm text-muted-foreground">The front camera often can&apos;t give enough detail. The rear camera with a helper works better.</li>
          )}
        </ul>
      )}

      {error && (
        <p role="alert" className="mt-4 rounded-2xl border border-foreground/40 px-4 py-3 text-sm">
          {error}
        </p>
      )}

      <p className="mt-4 flex gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        When you continue, this photo and your answers are sent to an AI image model (Anthropic&apos;s Claude, through the Hack Club AI service) to be described.
        Iris doesn&apos;t save the photo.
      </p>

      {busy && progress && (
        <div className="mt-4 rounded-2xl border p-4 text-sm" role="status" aria-live="polite">
          <p className="font-medium">{progress.phase === "uploading" ? "Sending the photo…" : "Looking at the photo…"}</p>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
            <div
              className={cn("h-full rounded-full bg-foreground transition-[width]", progress.phase === "analysing" && "animate-pulse")}
              style={{ width: `${progress.phase === "uploading" ? Math.round(progress.fraction * 40) : 70}%` }}
            />
          </div>
          <p className="mt-2 text-xs text-muted-foreground">This usually takes 10–40 seconds. You can cancel and keep this photo.</p>
          <button type="button" onClick={onCancel} className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl border text-sm font-medium hover:bg-accent">
            Cancel
          </button>
        </div>
      )}

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onRetake}
          disabled={busy}
          className={cn(
            "inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-opacity disabled:opacity-40",
            good ? "border" : "bg-foreground text-background",
          )}
        >
          <RotateCcw className="size-4" /> Retake
        </button>
        <button
          type="button"
          onClick={onAnalyse}
          disabled={busy}
          className={cn(
            "inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-opacity disabled:opacity-60",
            good ? "bg-foreground text-background" : "border",
          )}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
          {busy ? "Working…" : error ? "Try again" : good ? "Check this photo" : "Check it anyway"}
        </button>
      </div>
    </section>
  );
}

const OBSERVATION_LABELS: Record<keyof PhotoAnalysis["observations"], string> = {
  redness: "Redness of the white",
  lens_cloudiness: "Cloudy-looking pupil",
  eyelid: "Eyelids",
  discharge: "Discharge or crusting",
  yellow_whites: "Yellow tint to the white",
  angle_closure: "Signs of a sudden pressure attack",
};

const OBSERVATION_VALUES: Record<string, string> = {
  none: "Not seen",
  mild: "Mild",
  marked: "Marked",
  possible: "Possible",
  likely: "Likely",
  normal: "Look normal",
  swelling_or_lump: "Swelling or lump",
  drooping: "Drooping",
  present: "Present",
  cannot_assess: "Can't tell from this photo",
};

function Result({
  result,
  photo,
  match,
  onRetake,
  other,
  onOther,
}: {
  result: CheckResponse;
  photo: CapturedPhoto | null;
  match: MatchState;
  onRetake: () => void;
  other: "left" | "right" | null;
  onOther: (e: "left" | "right") => void;
}) {
  const a = result.analysis;

  if (!a.quality.usable) {
    const fix = MODEL_RETAKE[a.quality.problem] ?? RETAKE[PROBLEM_TO_ISSUE[a.quality.problem] ?? "low_contrast"];
    return (
      <section className="mt-6" data-testid="result-unusable">
        <TriageFirst urgency={result.triage.urgency} reasons={result.triage.reasons} />
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">About the photo, not your eye</p>
        <h2 className="mt-1 text-xl font-semibold outline-none" data-step-heading tabIndex={-1}>
          {fix.title}
        </h2>
        {a.quality.explanation && <p className="mt-2 text-sm text-muted-foreground">{a.quality.explanation}</p>}
        <div className="mt-4 rounded-2xl border p-4 text-sm">
          <p className="font-medium">How to fix it</p>
          <p className="mt-1 text-muted-foreground">{fix.fix}</p>
        </div>
        {!isUrgent(result.triage.urgency) && <TriageCard urgency={result.triage.urgency} reasons={result.triage.reasons} />}
        <button
          type="button"
          onClick={onRetake}
          className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-sm font-semibold text-background"
        >
          <Camera className="size-4" /> Retake the photo
        </button>
      </section>
    );
  }

  const text = CATEGORY_TEXT[a.category];
  const cataract = cataractSignals(a, match, photo).verdict;
  const urgency = worse(worse(result.triage.urgency, text.urgency), cataract.level === "signs" ? "soon" : "routine");
  const reasons = [...result.triage.reasons];
  if (URGENCY_ORDER.indexOf(text.urgency) > URGENCY_ORDER.indexOf(result.triage.urgency)) reasons.push(text.body);

  return (
    <section className="mt-6" data-testid={a.category === "inconclusive" ? "result-inconclusive" : "result-finding"}>
      <TriageFirst urgency={urgency} reasons={reasons} />
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">What the photo shows · educational, not a diagnosis</p>
      <h2 className="mt-1 text-xl font-semibold outline-none" data-step-heading tabIndex={-1}>
        {text.title}
      </h2>
      {a.summary && <p className="mt-2 text-sm">{a.summary}</p>}
      <p className="mt-2 text-sm text-muted-foreground">{text.body}</p>
      <p className="mt-2 text-xs text-muted-foreground">How sure: {a.confidence === "high" ? "fairly sure" : a.confidence === "medium" ? "somewhat sure" : "not very sure"}.</p>

      <div className="mt-4 grid gap-4 sm:grid-cols-[200px_1fr]">
        {photo && <AnnotatedPhoto photo={photo} className="rounded-xl" />}
        <dl className="divide-y rounded-2xl border text-sm">
          {(Object.keys(OBSERVATION_LABELS) as (keyof PhotoAnalysis["observations"])[]).map((k) => (
            <div key={k} className="flex justify-between gap-3 px-3 py-2">
              <dt className="text-muted-foreground">{OBSERVATION_LABELS[k]}</dt>
              <dd className="text-right font-medium">{OBSERVATION_VALUES[a.observations[k]] ?? a.observations[k]}</dd>
            </div>
          ))}
        </dl>
      </div>

      {!isUrgent(urgency) && <TriageCard urgency={urgency} reasons={reasons} />}

      <CataractCard analysis={a} match={match} photo={photo} />
      <ConditionCard name="Glaucoma" verdict={glaucomaVerdict(a)}>
        <GlaucomaNote />
      </ConditionCard>

      {photo && <PhoneFindings eye={photo.eye} quality={photo.quality} />}
      <PhotoMatch photo={match} single flagLabel="Leans cataract-like" />

      {other && (
        <button
          type="button"
          onClick={() => onOther(other)}
          className="mt-6 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-foreground text-sm font-semibold text-background"
        >
          <Camera className="size-4" /> Now check my {other} eye
        </button>
      )}
      <button type="button" onClick={onRetake} className="mt-3 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border text-sm font-medium">
        <RotateCcw className="size-4" /> Take another photo
      </button>
    </section>
  );
}

function CataractCard({ analysis, match, photo }: { analysis: PhotoAnalysis; match: MatchState; photo: CapturedPhoto | null }) {
  const { signals, verdict } = cataractSignals(analysis, match, photo);
  return <ConditionCard name="Cataract" verdict={verdict} signals={signals} />;
}

function GlaucomaNote() {
  return (
    <div className="mt-3 rounded-xl bg-muted/50 p-3 text-sm" data-testid="glaucoma-note">
      <p className="font-medium">The slow kind of glaucoma</p>
      <p className="mt-1 text-muted-foreground">
        This photo was checked for signs of a sudden eye-pressure attack (acute angle-closure glaucoma). The common, slow kind of glaucoma doesn&apos;t show
        in a photo. For that, the{" "}
        <Link href="/dashboard/scan" className="font-medium text-foreground underline underline-offset-4">
          pupil reflex test
        </Link>{" "}
        compares how your two pupils react to light, and an eye exam measures eye pressure and looks at the optic nerve.
      </p>
    </div>
  );
}

const isUrgent = (u: Urgency) => u === "emergency" || u === "same_day";

// Urgent next steps go first on the result, above the photo and the details.
function TriageFirst({ urgency, reasons }: { urgency: Urgency; reasons: string[] }) {
  if (!isUrgent(urgency)) return null;
  return (
    <div className="mb-4">
      <TriageCard urgency={urgency} reasons={reasons} />
      {urgency === "emergency" && (
        <a href="tel:911" className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl border-2 border-foreground text-sm font-semibold">
          Call 911
        </a>
      )}
    </div>
  );
}

function TriageCard({ urgency, reasons }: { urgency: Urgency; reasons: string[] }) {
  const text = URGENCY_TEXT[urgency];
  const strong = urgency === "emergency" || urgency === "same_day";
  return (
    <div className={cn("mt-4 rounded-2xl p-4 text-sm", strong ? "bg-foreground text-background" : "border")} data-testid="triage-card">
      <p className="font-semibold">{text.title}</p>
      {reasons.length > 0 && (
        <ul className={cn("mt-1 list-disc space-y-1 pl-5", !strong && "text-muted-foreground")}>
          {reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}
      <p className={cn("mt-1", !strong && "text-muted-foreground")}>{text.body}</p>
    </div>
  );
}

function CanCannot() {
  return (
    <details className="group mt-8 rounded-2xl border p-4 text-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between font-medium">
        What a phone photo can and can&apos;t show
        <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="mt-3 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="font-medium">Can show</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>Redness of the white of the eye</li>
            <li>A grey or milky-looking pupil (possible lens cloudiness)</li>
            <li>Eyelid swelling, lumps or drooping</li>
            <li>Discharge or crusting</li>
            <li>A yellow tint to the white of the eye</li>
            <li>Signs of a sudden eye-pressure attack (acute angle-closure glaucoma)</li>
          </ul>
        </div>
        <div>
          <p className="font-medium">Can&apos;t show</p>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-muted-foreground">
            <li>The common, slow kind of glaucoma, or eye pressure (a photo can only show signs of a sudden pressure attack)</li>
            <li>Diabetic eye disease, or retina and macula problems</li>
            <li>Optic nerve problems</li>
            <li>How well you see</li>
            <li>Early cataracts that don&apos;t change how the pupil looks</li>
          </ul>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Those need an eye exam with special equipment. A normal-looking photo doesn&apos;t mean the eye is healthy.
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        Urgent-care guidance is based on public advice from{" "}
        {CLINICAL_REVIEW.sources.map((s, i) => (
          <span key={s.url}>
            {i > 0 && ", "}
            <a href={s.url} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {s.label}
            </a>
          </span>
        ))}
        . It has not yet been reviewed by a clinician.
      </p>
    </details>
  );
}
