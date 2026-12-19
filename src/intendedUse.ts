/** What the app may and may not be relied on for. Shown in Help (About) and nowhere else, at the owner's wish. */
export const INTENDED_USE = {
  title: 'Safety warning',
  paragraphs: [
    'WayFarer estimates how an evacuation might go. It cannot certify that a building is safe, and it does not replace a fire-safety engineer or the fire department.',
    'It has not been compared with real evacuations yet. Never use its results as the only reason for a decision about safety.',
  ],
} as const;
