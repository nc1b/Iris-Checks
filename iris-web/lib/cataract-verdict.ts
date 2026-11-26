export type Finding = "yes" | "maybe" | "no" | "unknown";
export type Verdict = { title: string; body: string; level: "signs" | "possible" | "none" | "unknown" };

const VERDICTS: Record<Verdict["level"], Verdict> = {
  signs: {
    level: "signs",
    title: "Signs of a cloudy lens",
    body: "The pupil looks grey or cloudy instead of black, which can be a cataract. Book an eye exam in the next few weeks, sooner if your vision changed suddenly.",
  },
  possible: {
    level: "possible",
    title: "Possible cloudiness",
    body: "Some checks saw a slightly grey pupil, but they don't agree. Lighting and reflections can cause this too. Retake the photo in even light, and mention it at your next eye exam.",
  },
  none: {
    level: "none",
    title: "No sign of a cloudy lens",
    body: "The pupil looked clear. Early cataracts don't always show in a photo, so keep up regular eye exams.",
  },
  unknown: { level: "unknown", title: "Can't tell from this photo", body: "Too few checks could see the pupil clearly. Retake it closer, in even light." },
};

const LEANING_NOTE =
  " The photo match leaned cataract-like, but it often does for healthy eyes in phone photos, so it only counts when another check agrees.";

// The AI review looks at the photo itself, so it leads. The phone's pupil-colour reading backs it up.
// The photo match is the weakest check: on phone photos it often leans cataract-like even for healthy
// eyes, so it only counts when another check agrees.
export function cataractVerdict(ai: Finding, model: Finding, phone: Finding): Verdict {
  const level: Verdict["level"] =
    ai === "yes" || (ai === "maybe" && (phone === "yes" || model === "yes")) || (ai === "unknown" && phone === "yes" && model === "yes")
      ? "signs"
      : ai === "maybe" || (ai === "unknown" && (phone === "yes" || phone === "maybe")) || (ai === "no" && phone === "yes" && model === "yes")
        ? "possible"
        : ai === "no" || phone === "no"
          ? "none"
          : "unknown";
  const verdict = VERDICTS[level];
  if (level === "none" && (model === "yes" || model === "maybe")) {
    return { ...verdict, body: verdict.body.replace("The pupil looked clear.", "The pupil looked clear." + LEANING_NOTE) };
  }
  return verdict;
}
