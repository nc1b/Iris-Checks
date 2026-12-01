import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/blocks/legal-page";

export const metadata: Metadata = {
  title: "Cookie Policy",
  alternates: { canonical: "/cookies" },
  description: "The cookies and browser storage Iris uses, why, and how to clear them. No advertising or tracking cookies.",
};

const STORAGE: { name: string; where: string; why: string; kept: string }[] = [
  { name: "Clerk sign-in cookies (such as __session and __client_uat)", where: "Cookie", why: "Keep you signed in and protect your account", kept: "Until you sign out, or as set by Clerk" },
  { name: "iris-theme", where: "Local storage", why: "Your light or dark mode choice", kept: "Until you clear it" },
  { name: "iris-chat-messages", where: "Local storage", why: "Your recent questions to the assistant (up to 40), so they're there next time", kept: "Until you start a new chat or clear it" },
  { name: "iris-chat-position", where: "Local storage", why: "Where you dragged the chat button", kept: "Until you clear it" },
  { name: "iris-cookie-notice", where: "Local storage", why: "Remembers that you've seen the cookie notice", kept: "Until you clear it" },
  { name: "iris.research-log.v1", where: "Local storage", why: "Results from the pupil reflex test page, kept only on your device so you can export them", kept: "Until you clear the log" },
  { name: "iris-pending-scans", where: "Local storage", why: "A scan's numbers (never images) if our database was offline when you saved it; sent to your account later, then removed", kept: "Until it's saved" },
  { name: "iris-eye-check-draft", where: "Session storage", why: "Your eye photo check answers, so they survive signing in", kept: "Until you close the tab" },
  { name: "iris:scroll-target", where: "Session storage", why: "Which part of the home page to scroll to after a link", kept: "Until you close the tab" },
];

export default function CookiesPage() {
  return (
    <LegalPage
      title="Cookie Policy"
      updated="December 1, 2026"
      intro={
        <p>
          <strong className="text-foreground">The short version:</strong> Iris uses only what it needs to work: sign-in cookies, and a few settings saved
          in your own browser. There are no advertising, analytics or tracking cookies, and nothing is used to follow you to other websites. Because
          everything here is needed for a feature you chose to use, there&apos;s nothing to opt out of, but you can clear it all at any time.
        </p>
      }
      sections={[
        {
          heading: "What we store",
          body: (
            <div className="-mx-2 overflow-x-auto">
              <table className="w-full min-w-[36rem] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b text-foreground">
                    <th scope="col" className="px-2 py-2 font-medium">Name</th>
                    <th scope="col" className="px-2 py-2 font-medium">Where</th>
                    <th scope="col" className="px-2 py-2 font-medium">Why</th>
                    <th scope="col" className="px-2 py-2 font-medium">How long</th>
                  </tr>
                </thead>
                <tbody>
                  {STORAGE.map((s) => (
                    <tr key={s.name} className="border-b align-top">
                      <td className="px-2 py-2 font-mono text-xs text-foreground">{s.name}</td>
                      <td className="px-2 py-2">{s.where}</td>
                      <td className="px-2 py-2">{s.why}</td>
                      <td className="px-2 py-2">{s.kept}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
        {
          heading: "Things other services load",
          body: (
            <ul>
              <li>
                <strong>Clerk</strong> runs sign-in and sets the sign-in cookies above. See{" "}
                <a href="https://clerk.com/legal/privacy" target="_blank" rel="noreferrer">
                  Clerk&apos;s privacy policy
                </a>
                .
              </li>
              <li>
                <strong>Unsplash</strong> serves a few photos on the site, so your browser asks Unsplash&apos;s servers for them. Unsplash doesn&apos;t set
                cookies through those images.
              </li>
              <li>
                <strong>Google</strong> and <strong>jsDelivr</strong> host the eye-tracking models and software. Iris serves its own copy, and only
                asks their servers if that copy can&apos;t load. Neither sets cookies for this.
              </li>
            </ul>
          ),
        },
        {
          heading: "No analytics or advertising",
          body: (
            <p>
              Iris doesn&apos;t use Google Analytics, advertising pixels, session recording or any other tracking. Our host keeps standard server logs (see
              the <Link href="/privacy">Privacy Policy</Link>), which don&apos;t use cookies.
            </p>
          ),
        },
        {
          heading: "How to clear it",
          body: (
            <ul>
              <li>Use &quot;Clear saved data&quot; at the bottom of any page to remove your theme, chat history and chat position.</li>
              <li>Sign out to end your sign-in session.</li>
              <li>Clear this site&apos;s data in your browser settings to remove everything at once.</li>
            </ul>
          ),
        },
        {
          heading: "Changes and contact",
          body: (
            <p>
              If we ever add a cookie that isn&apos;t needed for a feature you chose, we&apos;ll ask first and update this page. Questions? Email{" "}
              <a href="mailto:support@irischecks.app">support@irischecks.app</a>.
            </p>
          ),
        },
      ]}
    />
  );
}
