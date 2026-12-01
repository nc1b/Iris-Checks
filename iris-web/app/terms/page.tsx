import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/blocks/legal-page";

export const metadata: Metadata = {
  title: "Terms of Service",
  alternates: { canonical: "/terms" },
  description: "The terms for using the Iris website and AI assistant.",
};

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of Service"
      updated="December 1, 2026"
      intro={
        <p>
          These terms are an agreement between you and the Iris team (&quot;we&quot;, &quot;us&quot;) about using the Iris website and its AI
          assistant. Iris is a student research project. By using the site, you agree to these terms and to our{" "}
          <Link href="/privacy">Privacy Policy</Link>. If you don&apos;t agree, please don&apos;t use the site.
        </p>
      }
      sections={[
        {
          heading: "Not medical advice",
          body: (
            <>
              <p>
                Iris is a <strong>research prototype, not a medical device</strong>. Nothing on this website, including the AI assistant and the
                eye checks, diagnoses, treats, cures or prevents any disease, or replaces a doctor, optometrist or other healthcare
                professional.
              </p>
              <p>
                Always ask a qualified professional about your health. Don&apos;t ignore or delay medical advice because of something you read here.
                <strong> If you think you have a medical emergency, call 911 or your local emergency number right away.</strong>
              </p>
            </>
          ),
        },
        {
          heading: "Who runs Iris",
          body: (
            <p>
              Iris (irischecks.app) is a non-commercial student research project run by the students listed on our{" "}
              <Link href="/team">Team page</Link>, based in Florida, USA. It isn&apos;t a company, a clinic or a healthcare provider, and it doesn&apos;t
              sell anything. You can reach us at <a href="mailto:support@irischecks.app">support@irischecks.app</a>.
            </p>
          ),
        },
        {
          heading: "Free to use: no payments or refunds",
          body: (
            <p>
              Iris is free. We don&apos;t charge for anything, take payment details, or offer paid features, so there is nothing to refund. If that ever
              changes, we&apos;ll publish the price and a refund policy here and ask you to agree before anything is charged.
            </p>
          ),
        },
        {
          heading: "Who can use Iris",
          body: (
            <p>
              You must be at least 13 years old to use Iris. If you&apos;re under 18, please use the site with permission from a parent or
              guardian, who agrees to these terms for you.
            </p>
          ),
        },
        {
          heading: "The eye checks are a research prototype",
          body: (
            <p>
              The pupil scan and eye photo check are early research tools that are still being tested, and how they work may change. Their
              results are screening information only, not a diagnosis. A result of &quot;looks typical&quot; does not mean your eyes are healthy,
              so keep having regular eye exams. See our <Link href="/privacy">Privacy Policy</Link> for what each check collects.
            </p>
          ),
        },
        {
          heading: "Health and safety",
          body: (
            <ul>
              <li>
                <strong>Flashing light:</strong> the pupil test flashes the screen brightly, close to your eye. Don&apos;t use it if flashing lights have
                ever caused you a seizure, migraine or fainting, or if your eye is painful or injured.
              </li>
              <li>Don&apos;t use the camera checks while driving, walking or doing anything that needs your attention.</li>
              <li>Under 18s should use Iris with a parent or guardian.</li>
              <li>For eye pain, sudden vision changes, an eye injury or a chemical in the eye, get medical help now instead of using Iris.</li>
            </ul>
          ),
        },
        {
          heading: "The AI assistant",
          body: (
            <ul>
              <li>The assistant uses an AI model provided through Hack Club AI. Its answers are generated automatically and can be wrong, incomplete or out of date.</li>
              <li>Don&apos;t rely on it for medical, legal, financial or other important decisions.</li>
              <li>Don&apos;t enter personal, contact or health information.</li>
              <li>You&apos;re responsible for what you type. You give us permission to send your messages to our AI providers to produce replies, as described in the Privacy Policy.</li>
              <li>We may limit how many messages you can send, or change or turn off the assistant at any time.</li>
            </ul>
          ),
        },
        {
          heading: "Acceptable use",
          body: (
            <>
              <p>When using Iris, please don&apos;t:</p>
              <ul>
                <li>Break the law or encourage others to</li>
                <li>Try to hack, overload, scrape, or get around security or rate limits on the website or the AI assistant</li>
                <li>Use the assistant to create harmful, hateful, harassing, sexual or violent content</li>
                <li>Try to make the assistant ignore its instructions, or reveal its instructions or keys</li>
                <li>Pretend to be the Iris team or misrepresent the project or its results</li>
              </ul>
              <p>We may block access for anyone who misuses the site.</p>
            </>
          ),
        },
        {
          heading: "Our content and credits",
          body: (
            <>
              <p>
                The Iris name, logo, text, design, screenshots and trailer belong to the Iris team. You may share links to the site and quote small
                parts with credit, but please don&apos;t copy the site or use our name or logo in a way that suggests we endorse you.
              </p>
              <ul>
                <li>
                  Photos from Unsplash are used under the{" "}
                  <a href="https://unsplash.com/license" target="_blank" rel="noreferrer">
                    Unsplash License
                  </a>
                  .
                </li>
                <li>
                  The vision simulations on the home page are courtesy of the{" "}
                  <a href="https://www.nei.nih.gov/" target="_blank" rel="noreferrer">
                    National Eye Institute, National Institutes of Health
                  </a>
                  .
                </li>
                <li>Portraits of Leonardo da Vinci and Benjamin Franklin are centuries-old works in the public domain.</li>
                <li>Research summaries link to the original published studies, which belong to their authors and publishers.</li>
              </ul>
            </>
          ),
        },
        {
          heading: "Laws that apply to Iris",
          body: (
            <ul>
              <li>
                <strong>Medical devices:</strong> Iris has not been reviewed, cleared or approved by the U.S. Food and Drug Administration or any other
                regulator. It is a research prototype for education, not a medical device, and must not be used to diagnose or treat anything.
              </li>
              <li>
                <strong>Health information:</strong> Iris isn&apos;t a healthcare provider, so HIPAA doesn&apos;t cover it, but we treat your eye
                measurements as sensitive health information. We only save them when you choose to, never sell them, and you can delete them at any time.
                Our <Link href="/privacy">Privacy Policy</Link> explains your rights, including under state consumer health data laws such as
                Washington&apos;s My Health My Data Act.
              </li>
              <li>
                <strong>Children:</strong> accounts are for people 13 and older, in line with the Children&apos;s Online Privacy Protection Act (COPPA).
              </li>
              <li>
                <strong>Accessibility:</strong> we work toward WCAG 2.2 AA; see our <Link href="/accessibility">accessibility statement</Link>.
              </li>
              <li>
                <strong>Quotes and claims:</strong> quotes on the site are from public figures, credited to them, and are not reviews or endorsements of
                Iris. Research numbers describe published studies of other systems, not Iris&apos;s own accuracy.
              </li>
            </ul>
          ),
        },
        {
          heading: "Links to other websites",
          body: (
            <p>
              The site links to other websites, such as research journals. We don&apos;t control them and aren&apos;t responsible for their content or
              privacy practices.
            </p>
          ),
        },
        {
          heading: "Changes and availability",
          body: (
            <p>
              Iris is a prototype and changes often. We may change, pause or stop any part of the website at any time, and it may sometimes be
              unavailable.
            </p>
          ),
        },
        {
          heading: "Disclaimer of warranties",
          body: (
            <p>
              The website and AI assistant are provided <strong>&quot;as is&quot; and &quot;as available&quot;</strong>, without warranties of any
              kind, including accuracy, reliability, fitness for a particular purpose or non-infringement, to the fullest extent the law allows.
            </p>
          ),
        },
        {
          heading: "Limitation of liability",
          body: (
            <p>
              To the fullest extent the law allows, the Iris team and its supporters are not liable for any indirect, incidental, special or
              consequential damages, or for any loss or harm that comes from using (or not being able to use) the website, relying on its content, or
              relying on AI assistant answers. Some places don&apos;t allow these limits, so they may not all apply to you.
            </p>
          ),
        },
        {
          heading: "Indemnity",
          body: (
            <p>
              If you misuse the website or break these terms and someone makes a claim against us because of it, you agree to cover the reasonable
              costs of that claim, to the extent the law allows.
            </p>
          ),
        },
        {
          heading: "Governing law",
          body: (
            <p>
              These terms are governed by the laws of the State of Florida and the United States, without regard to conflict-of-law rules, except where
              the law of your home country or state gives you protections that can&apos;t be waived.
            </p>
          ),
        },
        {
          heading: "Changes to these terms",
          body: (
            <p>
              We may update these terms as the project grows. The &quot;Last updated&quot; date shows the current version. If you keep using the site
              after changes, you accept the new terms.
            </p>
          ),
        },
        {
          heading: "Contact us",
          body: (
            <p>
              Questions about these terms? Email us at <a href="mailto:support@irischecks.app">support@irischecks.app</a>.
            </p>
          ),
        },
      ]}
    />
  );
}
