/** Preserve the requested calendar day and its offset, including DST boundaries. */
export function toLocalOffsetIso(value: Date): string {
  const offsetMinutes = -value.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absolute = Math.abs(offsetMinutes);
  const offsetHours = Math.floor(absolute / 60).toString().padStart(2, '0');
  const offsetRemainder = (absolute % 60).toString().padStart(2, '0');
  const local = new Date(value.getTime() - (value.getTimezoneOffset() * 60_000));
  return `${local.toISOString().slice(0, 19)}${sign}${offsetHours}:${offsetRemainder}`;
}
