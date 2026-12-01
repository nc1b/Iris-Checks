# Release checklist: real phones

Nothing ships to irischecks.app until this list passes on real phones. The automated checks (unit tests, the scan
bench, the browser runs with a fake camera) catch logic mistakes, but they can't show how a real camera, screen,
browser and battery saver behave.

## Before testing

- [ ] `npm test` passes (in `iris-web/`).
- [ ] `npm run lint` has no errors and `npm run build` succeeds.
- [ ] Scan bench: `node --import ./scripts/scan-bench/alias.mjs scripts/scan-bench/run.ts --n 120 --res 720` shows no
      drop from the last release (cataract flagged, glaucoma wrong flags, amplitude error).
- [ ] Database migrations in `iris-web/supabase/migrations/` are applied to the production project.
- [ ] `GET /api/health` returns `{"database":"ok"}` on the deployment being tested.

## Phones

| Phone | Browser | Why |
|---|---|---|
| Small iPhone (SE 2nd/3rd gen or similar) | Oldest Safari we support: **16.4** | Small screen, oldest engine |
| Current iPhone | Current Safari | What most iPhone users have |
| Android with 2–3 GB of memory | Current Chrome | Slow CPU, weak camera, tight memory |

Supported browsers: Safari 16.4+, Chrome/Edge 111+, Firefox 111+ (the Next.js 16 baseline). Older browsers and in-app
browsers get a message instead of a broken camera.

## Scenarios (run each on every phone)

| # | Scenario | Pass when |
|---|---|---|
| 1 | Cold start on a throttled connection (Chrome DevTools "Slow 4G" / iOS Network Link Conditioner "3G") | Camera permission, tracker download and first picture each show progress; time to first frame recorded |
| 2 | Warm start (second visit) | Models and WebAssembly come from the cache (no re-download) |
| 3 | Battery Saver / Low Power Mode on | Scan completes or says why it can't; no frozen camera |
| 4 | Camera permission denied, then allowed in settings | Clear message; Try again works after allowing |
| 5 | Link opened inside Instagram/TikTok | "Open in your browser" message; photo check still works through the phone's camera app |
| 6 | Interruption mid-flash: incoming call, lock the screen, switch apps | That eye is redone; the other eye's recording is kept; no stuck flash |
| 7 | Rotate the phone during the pupil scan | Asks to be held upright; the eye in progress is redone |
| 8 | Rotate during the photo check | Oval and crop stay matched; no photo from before the turn |
| 9 | Stop pressed in every phase (lining up, countdown, flash, between eyes) | Camera light goes off within a second; flash gone; screen can sleep again |
| 10 | Ten photo captures and retakes in one session | No slowdown, no crash, memory flat |
| 11 | Lost save response: turn on airplane mode right after tapping Save, then off and Save again | Exactly one scan in the dashboard |
| 12 | Database offline (point a preview at a paused project) | "Temporarily offline" message; scan kept on the phone and saved later |
| 13 | VoiceOver (iPhone) and TalkBack (Android) through both checks | Each step's heading is announced; Stop, Close, Switch and the shutter are reachable and labelled |
| 14 | 200% text size and landscape | Camera view keeps room; every control reachable |

## Measurements to record

| Metric | How | Target |
|---|---|---|
| Time to first camera frame | From tapping Open camera to the preview moving | Under 3 s warm, under 10 s cold on Slow 4G |
| Usable frames around the flash | Share of scans where reaction delay and speed are reported (not "unclear" for missing frames) | 85% or more |
| Scan completion rate | Scans that reach results without the person giving up | 90% or more |
| Successful saves | Saves that appear exactly once in the dashboard | 100% |
| Stop response | Tap to camera light off | Under 0.5 s in every phase |

## Flash timing (needs equipment)

The app records when it painted the flash and times the pupil from the camera frame where the eye brightened. Check
this against an outside clock once per phone model, at full and at half screen brightness:

1. Film the phone's screen and the eye from the side with a second phone in slow motion (240 fps).
2. Compare when the screen turns white in that video with the flash time the app logged (`?debug` shows it).
3. The difference should be under 50 ms, and the flash should last 1.0 s ± 50 ms.

## Hard rules

- Stop works in every phase.
- Any recording without enough evidence shows **Unclear**, never a guess: missing frames around the flash, one eye
  only for checks that compare both eyes, a lens that couldn't be measured.
- No result screen says or implies a diagnosis.
