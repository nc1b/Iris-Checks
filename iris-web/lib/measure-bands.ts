// Ranges used to describe the photo check's measurements. Kept apart from eye-locate so the results screen can use
// them without loading the eye-finding code.
export const MEASURE_BANDS = {
  pupilMm: { min: 1.5, max: 9 },
  darkness: { clear: 25, hazy: 40 },
  redness: { low: 0.15, high: 0.3 },
};
