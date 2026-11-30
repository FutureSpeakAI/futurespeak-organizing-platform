// Pure check for event timezone conversion. Run: TZ=UTC node --experimental-strip-types tz.check.mts
import { zonedInputToUtc as z, utcToZonedInput as u } from './src/lib/tz.ts';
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
