/** `hours`:`minutes` local time on the calendar day of `day`. */
export function atLocalTime(day: Date, hours: number, minutes: number): Date {
  const d = new Date(day);
  d.setHours(hours, minutes, 0, 0);
  return d;
}

/** `hours`:`minutes` local time on the calendar day `days` before `anchor`. */
export function localTimeBefore(
  anchor: Date,
  days: number,
  hours: number,
  minutes: number,
): Date {
  const d = new Date(anchor);
  d.setDate(d.getDate() - days);
  return atLocalTime(d, hours, minutes);
}

/**
 * The same local time on the next calendar day. Across a daylight-saving
 * change that is 23 or 25 hours later, not 24.
 */
export function nextLocalDay(d: Date): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + 1);
  return next;
}
