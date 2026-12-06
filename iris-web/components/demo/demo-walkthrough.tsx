"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CircleHelp, ListChecks, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DEMO_DURATION,
  DEMO_LIGHT_CUE_AT,
  DEMO_MIN_USABLE,
  DEMO_SAMPLE_ORDER,
  DEMO_SAMPLES,
  type DemoFrame,
  type DemoSample,
  type DemoSampleId,
} from "@/lib/demo-samples";
import { cn } from "@/lib/utils";

// Camera-free walkthrough. This component never touches the camera, never changes the screen's brightness or
// colour, never sets a timer to "record", and never sends anything over the network. It only steps through the
// synthetic samples in lib/demo-samples.ts.

const STEPS = ["Get ready", "Sample recording", "Quality check", "Result"] as const;

export function DemoWalkthrough() {
  const [sampleId, setSampleId] = useState<DemoSampleId>("clear");
  const [step, setStep] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const sample = DEMO_SAMPLES[sampleId];

  // Move focus to the new step's heading after Back/Next, so keyboard and screen reader users land on it.
  useEffect(() => {
    if (moved.current) headingRef.current?.focus();
  }, [step]);

  const go = (next: number) => {
    moved.current = true;
    setStep(Math.max(0, Math.min(STEPS.length - 1, next)));
  };

  return (
    <div className="grid gap-8">
      <fieldset className="grid gap-3">
        <legend className="mb-3 text-sm font-medium">Choose a synthetic sample</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {DEMO_SAMPLE_ORDER.map((id) => {
            const s = DEMO_SAMPLES[id];
            const checked = id === sampleId;
            return (
              <label
                key={id}
                className={cn(
                  "flex cursor-pointer gap-3 rounded-2xl border bg-card p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2",
                  checked ? "border-foreground" : "hover:bg-accent",
                )}
              >
                <input
                  type="radio"
                  name="demo-sample"
                  value={id}
                  checked={checked}
                  onChange={() => setSampleId(id)}
                  className="mt-1 size-4 shrink-0 accent-foreground"
                />
                <span>
                  <span className="block font-semibold">{s.name}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{s.summary}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <nav aria-label="Demo steps">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STEPS.map((label, i) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => go(i)}
                aria-current={i === step ? "step" : undefined}
                className={cn(
                  "flex min-h-12 w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
                  i === step ? "border-foreground bg-foreground text-background" : i < step ? "bg-muted" : "hover:bg-accent",
                )}
              >
                <span
                  aria-hidden
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs",
                    i === step ? "border-background" : "border-current",
                  )}
                >
                  {i + 1}
                </span>
                <span>
                  <span className="sr-only">Step {i + 1}: </span>
                  {label}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section aria-labelledby="demo-step-heading" className="rounded-3xl border bg-card p-6 md:p-8">
        <p className="text-sm text-muted-foreground" aria-hidden>
          Step {step + 1} of {STEPS.length} · {sample.name}
        </p>
        <h2 id="demo-step-heading" ref={headingRef} tabIndex={-1} className="mt-2 text-2xl font-bold focus:outline-none md:text-3xl">
          <span className="sr-only">
            Step {step + 1} of {STEPS.length}, {sample.name}:{" "}
          </span>
          {STEPS[step]}
        </h2>

        <div className="mt-6">
          {step === 0 && <GetReady sample={sample} />}
          {step === 1 && <Recording sample={sample} />}
          {step === 2 && <Quality sample={sample} />}
          {step === 3 && <Outcome sample={sample} />}
        </div>

        <div className="mt-8 flex flex-wrap gap-3 border-t pt-6">
          <Button type="button" variant="outline" onClick={() => go(step - 1)} disabled={step === 0} className="min-h-12">
            <ArrowLeft className="mr-2 size-4" aria-hidden /> Back
          </Button>
          {step < STEPS.length - 1 ? (
            <Button type="button" onClick={() => go(step + 1)} className="min-h-12">
              Next: {STEPS[step + 1]} <ArrowRight className="ml-2 size-4" aria-hidden />
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => {
                setSampleId(sampleId === "clear" ? "poor" : "clear");
                go(0);
              }}
              className="min-h-12"
            >
              <RotateCcw className="mr-2 size-4" aria-hidden /> Try {sampleId === "clear" ? "the poor-quality" : "the clear"} sample
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}

function GetReady({ sample }: { sample: DemoSample }) {
  return (
    <div className="grid gap-4 text-muted-foreground">
      <p>
        In the real scan, Iris would now ask to use your front camera and coach you into position. <strong className="text-foreground">This demo skips
        all of that.</strong> It doesn&apos;t ask for the camera, doesn&apos;t record anything and doesn&apos;t flash the screen.
      </p>
      <div>
        <h3 className="font-semibold text-foreground">How this made-up recording was &quot;taken&quot;</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          {sample.setting.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Recording({ sample }: { sample: DemoSample }) {
  const dropped = sample.frames.filter((f) => f.ratio === null).length;
  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground">
        The real scan tracks pupil size frame by frame while the screen lights up. Here you see a synthetic curve instead. The light cue is only a
        dashed line on the chart; nothing flashes.
      </p>
      <PupilChart frames={sample.frames} />
      <p className="text-sm text-muted-foreground">
        {sample.frames.length} synthetic frames over {DEMO_DURATION} seconds. Gaps in the line are the {dropped} frames that would be dropped for a
        blink, blur or glare.
      </p>
    </div>
  );
}

function Quality({ sample }: { sample: DemoSample }) {
  const q = sample.quality;
  const usable = Math.round(q.usableFraction * 100);
  const enough = q.verdict === "usable";
  return (
    <div className="grid gap-5">
      <dl className="grid gap-3 sm:grid-cols-4">
        {[
          { label: "Usable frames", value: `${usable}%` },
          { label: "Blinks", value: q.blinks },
          { label: "Blurry frames", value: q.blurry },
          { label: "Frames with glare", value: q.glare },
        ].map((item) => (
          <div key={item.label} className="rounded-2xl border p-4">
            <dt className="text-sm text-muted-foreground">{item.label}</dt>
            <dd className="mt-1 text-2xl font-semibold">{item.value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Usable frames, against the {Math.round(DEMO_MIN_USABLE * 100)}% minimum</p>
        <div
          role="meter"
          aria-label="Usable frames"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={usable}
          aria-valuetext={`${usable}% usable; at least ${Math.round(DEMO_MIN_USABLE * 100)}% needed`}
          className="relative h-3 overflow-hidden rounded-full border bg-muted"
        >
          <div className={cn("h-full", enough ? "bg-foreground" : "bg-muted-foreground")} style={{ width: `${usable}%` }} />
          <div aria-hidden className="absolute inset-y-0 w-0.5 bg-background" style={{ left: `${DEMO_MIN_USABLE * 100}%` }} />
        </div>
      </div>
      <p className={cn("rounded-2xl border p-4", enough ? "" : "border-dashed")}>
        <strong>{enough ? "Enough clear frames." : "Not enough clear frames."}</strong> {q.explanation}
      </p>
    </div>
  );
}

function Outcome({ sample }: { sample: DemoSample }) {
  const o = sample.outcome;
  return (
    <div className="grid gap-5">
      <div className={cn("rounded-2xl border p-5", o.kind === "inconclusive" && "border-dashed")}>
        <p className="flex items-center gap-2 font-semibold">
          {o.kind === "inconclusive" ? <CircleHelp className="size-5" aria-hidden /> : <ListChecks className="size-5" aria-hidden />}
          {o.title}
        </p>
        <p className="mt-2 text-muted-foreground">{o.body}</p>
      </div>

      {o.measures.length > 0 && (
        <dl className="grid gap-3 sm:grid-cols-3">
          {o.measures.map((m) => (
            <div key={m.label} className="rounded-2xl border p-4">
              <dt className="text-sm text-muted-foreground">{m.label}</dt>
              <dd className="mt-1 text-xl font-semibold">{m.value}</dd>
              <dd className="mt-1 text-xs text-muted-foreground">{m.note}</dd>
            </div>
          ))}
        </dl>
      )}

      <div>
        <h3 className="font-semibold">{o.kind === "inconclusive" ? "What the real app suggests next" : "Keep in mind"}</h3>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          {o.nextSteps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ul>
      </div>

      <p className="text-sm text-muted-foreground">
        Want to try the real check? It needs your camera and works best on a phone:{" "}
        <Link href="/scan" className="font-medium text-foreground underline underline-offset-4">
          go to the camera scan page
        </Link>
        .
      </p>
    </div>
  );
}

// A narrow viewBox keeps the labels readable on phones; the figure is capped in width on larger screens.
const W = 400;
const H = 230;
const PAD = { left: 46, right: 14, top: 22, bottom: 34 };
const Y_MIN = 0.25;
const Y_MAX = 0.55;

function PupilChart({ frames }: { frames: DemoFrame[] }) {
  const titleId = useId();
  const descId = useId();
  const x = (t: number) => PAD.left + (t / DEMO_DURATION) * (W - PAD.left - PAD.right);
  const y = (r: number) => PAD.top + (1 - (r - Y_MIN) / (Y_MAX - Y_MIN)) * (H - PAD.top - PAD.bottom);

  // Split the line wherever a frame was dropped.
  const segments: string[] = [];
  let current: string[] = [];
  for (const f of frames) {
    if (f.ratio === null) {
      if (current.length) segments.push(current.join(" "));
      current = [];
    } else current.push(`${x(f.t).toFixed(1)},${y(f.ratio).toFixed(1)}`);
  }
  if (current.length) segments.push(current.join(" "));

  const usable = frames.filter((f) => f.ratio !== null).length;

  return (
    <figure className="max-w-xl rounded-2xl border p-3">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-labelledby={`${titleId} ${descId}`} className="h-auto w-full text-foreground">
        <title id={titleId}>Synthetic pupil size over time</title>
        <desc id={descId}>
          {`Pupil size as a share of the iris, from 0 to ${DEMO_DURATION} seconds, with a light cue at ${DEMO_LIGHT_CUE_AT} seconds. ${usable} of ${frames.length} frames are usable; the rest show as gaps.`}
        </desc>
        {[0.3, 0.4, 0.5].map((r) => (
          <g key={r}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(r)} y2={y(r)} className="stroke-border" strokeWidth={1} />
            <text x={PAD.left - 8} y={y(r) + 4} textAnchor="end" className="fill-muted-foreground text-[14px]">
              {Math.round(r * 100)}%
            </text>
          </g>
        ))}
        {Array.from({ length: DEMO_DURATION + 1 }, (_, t) => (
          <text key={t} x={x(t)} y={H - 10} textAnchor="middle" className="fill-muted-foreground text-[14px]">
            {t}s
          </text>
        ))}
        <line
          x1={x(DEMO_LIGHT_CUE_AT)}
          x2={x(DEMO_LIGHT_CUE_AT)}
          y1={PAD.top}
          y2={H - PAD.bottom}
          stroke="currentColor"
          strokeDasharray="4 4"
          strokeWidth={1}
          opacity={0.6}
        />
        <text x={x(DEMO_LIGHT_CUE_AT) + 6} y={PAD.top - 6} className="fill-muted-foreground text-[14px]">
          Light cue (no flash)
        </text>
        {segments.map((points, i) =>
          points.includes(" ") ? (
            <polyline key={i} points={points} fill="none" stroke="currentColor" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
          ) : (
            <circle key={i} cx={points.split(",")[0]} cy={points.split(",")[1]} r={2.5} fill="currentColor" />
          ),
        )}
      </svg>
      <figcaption className="px-1 pt-2 text-xs text-muted-foreground">Synthetic data. Not from a camera or a real person.</figcaption>
    </figure>
  );
}
