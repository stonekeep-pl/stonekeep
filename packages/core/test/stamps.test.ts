/** Roles and days of the entries a person signs (`dpia`, `audyt`). */
import { describe, expect, it } from 'vitest';
import {
  dayProblem,
  dayProblemPl,
  isBareInspector,
  isOfficerRole,
  newestDay,
  roleKey,
  sameRole,
} from '../src/stamps.js';

describe('roles', () => {
  it('are compared by their letters: spacing, dots, case, marks and width do not matter', () => {
    expect(roleKey('I.O.D.')).toBe('iod');
    expect(roleKey('ＩＯＤ')).toBe('iod');
    expect(sameRole('Właściciel  sklepu', 'wlasciciel sklepu')).toBe(true);
    expect(sameRole('właściciel', 'właściciel sklepu')).toBe(false);
    // a role without a letter is equal to nothing, itself included
    expect(sameRole('123', '123')).toBe(false);
  });

  it('the officer is known in Polish, English and German, short and in full', () => {
    for (const role of [
      'IOD',
      'iod',
      'I.O.D.',
      'I O D',
      'ＩＯＤ',
      'IOD spółki',
      'DPO',
      'd.p.o',
      'ABI',
      'IODO',
      'Inspektor Ochrony Danych',
      'inspektorka ochrony danych',
      'zastępca inspektora ochrony danych',
      'inspektor danych osobowych',
      'inspektor ds. ochrony danych',
      'Data Protection Officer',
      'data-protection-officer',
      'Datenschutzbeauftragter',
      'Datenschutzbeauftragte',
    ])
      expect(isOfficerRole(role), role).toBe(true);
    for (const role of ['właściciel sklepu', 'zarząd', 'kierownik apteki', 'programista', 'period'])
      expect(isOfficerRole(role), role).toBe(false);
  });

  it('an inspector of another kind is the officer of nobody, and the bare word is only a doubt', () => {
    for (const role of [
      'inspektor BHP',
      'kierownik i inspektor BHP',
      'inspektor nadzoru budowlanego',
      'inspektor baz danych',
      'inspektor',
      'Inspector',
    ])
      expect(isOfficerRole(role), role).toBe(false);
    for (const role of ['inspektor', 'Inspektorka', ' INSPEKTOR ', 'Inspector'])
      expect(isBareInspector(role), role).toBe(true);
    for (const role of ['inspektor BHP', 'IOD', 'inspektor ochrony danych', 'właściciel'])
      expect(isBareInspector(role), role).toBe(false);
  });
});

describe('days', () => {
  it('no entry after today, and no decision before what it covers', () => {
    expect(dayProblem('2031-05-05', '2026-12-26')).toBe('after-today');
    expect(dayProblem('2026-12-26', '2026-12-26')).toBeUndefined();
    expect(dayProblem('2020-01-01', '2026-12-26', ['2026-12-21'])).toBe('before-covered');
    expect(dayProblem('2026-12-21', '2026-12-26', ['2026-12-21', '2026-11-02'])).toBeUndefined();
    // without a day of the command only the order of the entries is checked
    expect(dayProblem('2031-05-05', undefined)).toBeUndefined();
    expect(newestDay(['2026-01-02', undefined, '2026-12-21', '2025-12-31'])).toBe('2026-12-21');
    expect(newestDay([])).toBeUndefined();
    expect(dayProblemPl('after-today', '2031-05-05', '2026-12-26')).toContain('późniejszą');
  });
});
