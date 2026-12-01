"use client";

import { useState } from "react";
import type { CameraSupport } from "@/lib/browser-support";

export function SupportNotice({ support }: { support: Exclude<CameraSupport, { ok: true }> }) {
  const [copied, setCopied] = useState(false);
  return (
    <div role="alert" className="mt-4 rounded-2xl border-2 border-foreground p-4 text-sm">
      <p className="font-medium">{support.message}</p>
      {support.reason === "in_app" && (
        <button
          type="button"
          onClick={() => navigator.clipboard?.writeText(window.location.href).then(() => setCopied(true), () => {})}
          className="mt-3 inline-flex h-12 w-full items-center justify-center rounded-2xl border text-sm font-medium hover:bg-accent"
        >
          {copied ? "Link copied. Paste it into Safari or Chrome." : "Copy link to open in your browser"}
        </button>
      )}
    </div>
  );
}
