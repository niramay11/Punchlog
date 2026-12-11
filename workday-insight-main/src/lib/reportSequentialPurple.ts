/** Sequential single-hue (purple) intensity for magnitude-per-bar charts:
 * the highest value(s) get full bright purple, the mid-range a bit lighter,
 * and the lowest lighter still — magnitude reads off the color, not just
 * the bar height. Fixed three tiers, reused across report charts. */
export function purpleIntensity(value: number, maxValue: number): string {
  const intensity = maxValue > 0 ? value / maxValue : 0;
  if (intensity >= 0.66) return "rgba(168, 85, 247, 0.95)";
  if (intensity >= 0.33) return "rgba(168, 85, 247, 0.6)";
  return "rgba(168, 85, 247, 0.3)";
}
