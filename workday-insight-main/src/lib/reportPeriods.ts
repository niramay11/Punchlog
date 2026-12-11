import { differenceInCalendarDays, subDays, format } from "date-fns";

/** Returns the immediately-preceding window of equal length to [startDate, endDate],
 * with no overlap — used to compute period-over-period deltas. Works for the
 * 7/30/90-day presets today and any future custom range, since it derives the
 * length from the given dates rather than assuming a fixed size. */
export function getPreviousPeriod(startDate: string, endDate: string): { startDate: string; endDate: string } {
  const start = new Date(startDate);
  const end = new Date(endDate);
  const dayCount = differenceInCalendarDays(end, start) + 1;

  const prevEnd = subDays(start, 1);
  const prevStart = subDays(start, dayCount);

  return {
    startDate: format(prevStart, "yyyy-MM-dd'T'00:00:00"),
    endDate: format(prevEnd, "yyyy-MM-dd'T'23:59:59"),
  };
}
