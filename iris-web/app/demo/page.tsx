import type { Metadata } from "next";
import { FlaskConical } from "lucide-react";
import { SiteNav } from "@/components/blocks/site-nav";
import { SiteFooter } from "@/components/blocks/site-footer";
import { DemoWalkthrough } from "@/components/demo/demo-walkthrough";

export const metadata: Metadata = {
  title: "Camera-free demo",
  alternates: { canonical: "/demo" },
  description:
    "A camera-free walkthrough of the Iris result flow using only synthetic sample data, including an inconclusive poor-quality example. No camera, no screen flash, no uploads, and no health results.",
};

export default function DemoPage() {
  return (
    <>
      <SiteNav />
      <main className="flex-1 px-6 pb-24 pt-32">
        <div className="mx-auto max-w-4xl">
          <p className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm font-medium">
            <FlaskConical className="size-4" aria-hidden /> Demo · synthetic sample data
          </p>
          <h1 className="mt-4 text-balance text-3xl font-bold md:text-5xl">See how an Iris check flows, without a camera</h1>
          <p className="mt-4 max-w-2xl text-muted-foreground">
            Step through two made-up recordings: one clear, and one too poor to judge. It shows what happens between starting a check and seeing
            the result, including when Iris says it can&apos;t tell.
          </p>

          <aside aria-label="About this demo" className="mt-6 rounded-2xl border border-dashed p-5 text-sm">
            <p className="font-semibold">What this demo does and doesn&apos;t do</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>It never asks for your camera and never flashes or brightens the screen.</li>
              <li>It uses only synthetic sample data that is built into the page. Nothing is recorded, saved or uploaded.</li>
              <li>It gives no health result about you or anyone else. Iris is a research prototype, not a medical device, and can&apos;t diagnose any condition.</li>
            </ul>
          </aside>

          <div className="mt-10">
            <DemoWalkthrough />
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
