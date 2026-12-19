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
