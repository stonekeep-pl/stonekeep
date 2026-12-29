// Expected dates in dsar-calendar.cases.json were derived by hand, without looking at the code.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  addMonths,
  dateInZone,
  daysUntil,
  polishHolidays,
  responseDeadline,
} from '../src/dsar/calendar.js';

interface Case {
  id: string;
  receivedAt: string;
  extended: boolean;
  expectedNominal: string;
  expectedDeadline: string;
  contested: boolean;
  why: string;
}
const data = JSON.parse(
  readFileSync(new URL('./dsar-calendar.cases.json', import.meta.url), 'utf8'),
) as { holidays: Record<string, (string | { date: string })[]>; cases: Case[] };

describe('response deadline in Europe/Warsaw', () => {
  it.each(data.cases.map((c) => [c.id, c] as const))('%s', (_, c) => {
    const r = responseDeadline(c.receivedAt, { extended: c.extended });
    expect([r.safeDate, r.deadline], c.why).toEqual([c.expectedNominal, c.expectedDeadline]);
    expect(r.safeDate <= r.deadline).toBe(true);
    if (c.contested) expect(r.review.length).toBeGreaterThan(0);
  });

  it.each(Object.entries(data.holidays))('public holidays in %s', (year, days) => {
    const expected = days.map((d) => (typeof d === 'string' ? d : d.date)).sort();
    expect([...polishHolidays(Number(year)).keys()].sort()).toEqual(expected);
  });

  it('counts 24 December as a holiday only from 2025', () => {
    expect(polishHolidays(2024).has('2024-12-24')).toBe(false);
    expect(polishHolidays(2025).has('2025-12-24')).toBe(true);
  });

  it('marks every reading of the law that a person should check', () => {
    expect(responseDeadline('2026-03-10T12:00:00+01:00').review).toEqual([]);
    expect(responseDeadline('2026-01-31T12:00:00+01:00')).toMatchObject({
      safeDate: '2026-02-28',
      deadline: '2026-03-02',
      review: ['moved_to_working_day', 'month_end'],
      skipped: [
        { date: '2026-02-28', reason: 'saturday' },
        { date: '2026-03-01', reason: 'sunday' },
      ],
    });
    expect(responseDeadline('2026-03-10T23:30:00+01:00').review).toContain(
      'received_near_midnight',
    );
    expect(responseDeadline('2026-03-10T12:00:00+01:00', { extended: true }).review).toContain(
      'extension_from_receipt',
    );
  });

  it('refuses local times without an offset and dates that do not exist', () => {
    for (const bad of [
      '2026-03-10T12:00',
      '2026-03-10',
      '10.03.2026',
      '2026-03-10T24:00:00+01:00',
      '2026-03-10T10:00:00+23:59',
      '',
    ])
      expect(() => dateInZone(bad), bad).toThrow(/offset/);
    for (const bad of [
      '2026-13-01T00:00:00Z',
      '2026-02-30T10:00:00+01:00',
      '2026-06-31T10:00:00+02:00',
      '2026-02-29T10:00:00Z',
      '2026-04-31T10:00Z',
    ]) {
      expect(() => dateInZone(bad), bad).toThrow(/offset|calendar date/);
      expect(() => responseDeadline(bad), bad).toThrow(/offset|calendar date/);
    }
    expect(dateInZone('2028-02-29T23:30:00Z')).toBe('2028-03-01');
    expect(() => addMonths('2026-02-30', 1)).toThrow(/calendar date/);
  });

  it('refuses another time zone: its holidays were never checked', () => {
    for (const timeZone of ['Europe/Berlin', 'Pacific/Kiritimati', 'Nope/Zone'])
      expect(() =>
        responseDeadline('2026-12-06T12:00:00+01:00', { timeZone: timeZone as 'Europe/Warsaw' }),
      ).toThrow(/holidays of other countries were not checked/);
  });

  it('counts whole days over a clock change', () => {
    expect(daysUntil('2026-03-30', '2026-03-28')).toBe(2);
    expect(daysUntil('2026-10-24', '2026-10-26')).toBe(-2);
  });
});
