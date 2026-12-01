"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore, useState } from "react";

const KEY = "iris-cookie-notice";
const HIDDEN_ON = ["/dashboard/scan", "/dashboard/eye-check", "/cookies"];

function seen() {
  try {
    return localStorage.getItem(KEY) === "seen";
  } catch {
    return true;
  }
}

// Iris only uses cookies and storage needed for features you choose, so this is a notice, not a consent wall:
// it says what's used and links to the details, once.
export function CookieNotice() {
  const pathname = usePathname();
  const already = useSyncExternalStore(
    () => () => {},
    seen,
    () => true,
  );
  const [closed, setClosed] = useState(false);
  if (already || closed || HIDDEN_ON.some((p) => pathname.startsWith(p))) return null;
  const close = () => {
    try {
      localStorage.setItem(KEY, "seen");
    } catch {}
    setClosed(true);
  };
  return (
    <div
      role="region"
      aria-label="Cookie notice"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-xl flex-col gap-3 rounded-2xl border bg-background/95 p-4 text-sm shadow-xl backdrop-blur sm:flex-row sm:items-center"
    >
      <p className="flex-1 text-muted-foreground">
        Iris only uses the cookies and storage it needs to work: sign-in, and settings saved on your device. No ads or tracking.{" "}
        <Link href="/cookies" className="font-medium text-foreground underline underline-offset-4">
          Cookie Policy
        </Link>
      </p>
      <button type="button" onClick={close} className="h-11 shrink-0 rounded-xl bg-foreground px-5 font-medium text-background">
        OK
      </button>
    </div>
  );
}
