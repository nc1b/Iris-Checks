import type { Metadata } from "next";
import { LegalPage } from "@/components/blocks/legal-page";

export const metadata: Metadata = {
  title: "Accessibility",
  alternates: { canonical: "/accessibility" },
  description: "How Iris works toward WCAG 2.2 AA, what's been checked, known limits of the camera checks, and how to tell us about a problem.",
};

export default function AccessibilityPage() {
  return (
    <LegalPage
      title="Accessibility"
      updated="December 1, 2026"
      intro={
        <p>
          We want everyone to be able to use Iris, including people who use a screen reader, keyboard, switch control, large text or zoom. We aim to
          meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. Iris is a student project, so if something gets in your way, please tell
          us and we&apos;ll fix it.
        </p>
      }
      sections={[
        {
          heading: "What we've done",
          body: (
            <ul>
              <li>Every page is checked with the axe accessibility checker, in light and dark mode, before release.</li>
              <li>Text and controls meet AA color contrast in both themes.</li>
              <li>Everything can be used with a keyboard; focus is visible and moves to each new step of the eye checks.</li>
              <li>Buttons have clear names that match what they say on screen, and the camera controls are at least 48 pixels across.</li>
              <li>Images have text alternatives; decorative images are hidden from screen readers.</li>
              <li>Text fields use at least 16 pixel text on phones, so the page doesn&apos;t zoom when you type.</li>
              <li>The camera screens work in portrait and landscape, and with large text.</li>
              <li>Animations respect your device&apos;s &quot;reduce motion&quot; setting.</li>
              <li>The pupil test can talk you through each step out loud (voice guidance), and you can stop it at any moment.</li>
            </ul>
          ),
        },
        {
          heading: "Known limits",
          body: (
            <ul>
              <li>
                The camera checks need you to hold a phone close to your eye and look at a point on the screen. People with low vision may find it easier
                with a helper, and the eye photo check is designed for a helper to hold the phone.
              </li>
              <li>The pupil test uses a bright screen flash. Don&apos;t use it if flashing lights could trigger a seizure or migraine for you.</li>
              <li>The research notebook includes some tables that are easier to read on a larger screen.</li>
              <li>We haven&apos;t yet had the site reviewed by a disabled user panel or an outside auditor. That&apos;s planned before any public release.</li>
            </ul>
          ),
        },
        {
          heading: "Tell us about a problem",
          body: (
            <p>
              Email <a href="mailto:support@irischecks.app">support@irischecks.app</a> with the page and what happened. We aim to reply within five
              working days, and we&apos;ll help you get the information you need another way in the meantime.
            </p>
          ),
        },
      ]}
    />
  );
}
