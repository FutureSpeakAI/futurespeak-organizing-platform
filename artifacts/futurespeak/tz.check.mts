// Pure check for event timezone conversion. Run: TZ=UTC node --experimental-strip-types tz.check.mts
import { zonedInputToUtc as z, utcToZonedInput as u, eventSchedule as e } from './src/lib/tz.ts';
const eq = (n: string, a: unknown, b: unknown) => { const ok = JSON.stringify(a) === JSON.stringify(b); console.log(ok ? 'PASS' : 'FAIL', n, JSON.stringify(a)); if (!ok) process.exitCode = 1; };
eq('NY winter', z('2025-01-15T15:00', 'America/New_York'), { ok: true, iso: '2025-01-15T20:00:00.000Z' });
eq('NY roundtrip', u('2025-01-15T20:00:00.000Z', 'America/New_York'), '2025-01-15T15:00');
eq('NY summer', z('2025-07-15T15:00', 'America/New_York'), { ok: true, iso: '2025-07-15T19:00:00.000Z' });
eq('London BST', z('2025-06-01T09:30', 'Europe/London'), { ok: true, iso: '2025-06-01T08:30:00.000Z' });
eq('London gap', z('2025-03-30T01:30', 'Europe/London'), { ok: false, reason: 'nonexistent' });
eq('London ambiguous earlier', z('2025-10-26T01:30', 'Europe/London'), { ok: true, iso: '2025-10-26T00:30:00.000Z' });
eq('NY gap', z('2025-03-09T02:30', 'America/New_York'), { ok: false, reason: 'nonexistent' });
eq('Kolkata', z('2025-01-01T00:00', 'Asia/Kolkata'), { ok: true, iso: '2024-12-31T18:30:00.000Z' });
eq('bad zone', z('2025-01-01T00:00', 'Mars/Base'), { ok: false, reason: 'zone' });
eq('UTC', z('2025-01-01T00:00', 'UTC'), { ok: true, iso: '2025-01-01T00:00:00.000Z' });
eq('event UTC clock, not browser clock', e({ startsAt:'2026-12-14T12:00:00Z', endsAt:'2026-12-14T13:00:00Z', timezone:'UTC' }).range, '12:00 PM UTC – 1:00 PM UTC (UTC)');
eq('event Chicago winter offset', e({ startsAt:'2026-12-14T12:00:00Z', timezone:'America/Chicago' }).range, '6:00 AM UTC-6 (America/Chicago)');
eq('event Chicago summer offset', e({ startsAt:'2026-07-14T12:00:00Z', timezone:'America/Chicago' }).range, '7:00 AM UTC-5 (America/Chicago)');
eq('event crosses date boundary in named zone', e({ startsAt:'2026-12-14T02:00:00Z', timezone:'America/Chicago' }).day, '13');
eq('event repeated hour states both distinct offsets', e({ startsAt:'2026-11-01T06:30:00Z', endsAt:'2026-11-01T07:30:00Z', timezone:'America/Chicago' }).range, '1:30 AM UTC-5 – 1:30 AM UTC-6 (America/Chicago)');
eq('event spring transition keeps actual duration', e({ startsAt:'2026-03-08T07:30:00Z', endsAt:'2026-03-08T08:30:00Z', timezone:'America/Chicago' }).range, '1:30 AM UTC-6 – 3:30 AM UTC-5 (America/Chicago)');
