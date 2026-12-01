/** Wall-clock <-> UTC conversion for a named IANA zone, using only Intl. */

export function isValidZone(tz: string): boolean {
  if (!tz) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Present the stored instant in the event's zone, never the browser's zone.
 * Include each endpoint's UTC offset so a DST transition is not ambiguous. */
export function eventSchedule(data: Record<string, unknown>) {
  const zone = typeof data.timezone === 'string' && isValidZone(data.timezone) ? data.timezone : 'UTC';
  const start = new Date(String(data.startsAt ?? ''));
  const end = data.endsAt ? new Date(String(data.endsAt)) : null;
  const format = (date: Date, options: Intl.DateTimeFormatOptions) => Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en-US', { timeZone: zone, ...options }).format(date);
  const date = format(start, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  const time = (d: Date) => format(d, { hour: 'numeric', minute: '2-digit', timeZoneName: 'shortOffset' }).replace(/\bGMT/g, 'UTC').replace(/UTC\+0\b/g, 'UTC');
  const endDate = end ? format(end, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) : '';
  const range = `${time(start)}${end ? ` – ${endDate !== date ? `${endDate}, ` : ''}${time(end)}` : ''} (${zone})`;
  return { zone, date, range, label: `${date}, ${range}`, month: format(start, { month: 'short' }), day: format(start, { day: 'numeric' }), weekday: format(start, { weekday: 'short' }) };
}

/** Wall-clock parts of instant `ms` in `tz`, as "YYYY-MM-DDTHH:mm". */
export function utcToZonedInput(iso: string, tz: string): string {
  if (!iso) return '';
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '';
  return fmt(ms, tz);
}

function fmt(ms: number, tz: string): string {
  const p: Record<string, string> = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms))) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

/** Offset (ms) of tz at instant ms: wall-clock-as-UTC minus actual UTC. */
function offsetAt(ms: number, tz: string): number {
  const w = fmt(ms, tz);
  return Date.UTC(+w.slice(0, 4), +w.slice(5, 7) - 1, +w.slice(8, 10), +w.slice(11, 13), +w.slice(14, 16)) - Math.floor(ms / 60000) * 60000;
}

export type ZonedResult = { ok: true; iso: string } | { ok: false; reason: 'format' | 'zone' | 'nonexistent' };

/** Interpret "YYYY-MM-DDTHH:mm" as wall-clock time in tz. Ambiguous (repeated) times resolve to the earlier instant. */
export function zonedInputToUtc(local: string, tz: string): ZonedResult {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return { ok: false, reason: 'format' };
  if (!isValidZone(tz)) return { ok: false, reason: 'zone' };
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const candidates = new Set<number>();
  for (const probe of [guess - 36e5 * 14, guess, guess + 36e5 * 14]) candidates.add(guess - offsetAt(probe, tz));
  for (const o of [offsetAt(guess, tz)]) candidates.add(guess - o);
  const valid = [...candidates].filter((t) => fmt(t, tz) === local).sort((a, b) => a - b);
  if (!valid.length) return { ok: false, reason: 'nonexistent' };
  return { ok: true, iso: new Date(valid[0]).toISOString() };
}
