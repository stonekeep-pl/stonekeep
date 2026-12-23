/**
 * Which report lies in a folder: whose, about what, made when. A valid signature says who made a
 * report; that it is the one somebody waits for has to be read, or asked for with an option.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { printable } from '@stonekeep/core';

interface Wanted {
  client?: string | undefined;
  caseNumber?: string | undefined;
  release?: string | undefined;
}

export interface ReportIdentity {
  client?: string | undefined;
  project?: string | undefined;
  kind?: string | undefined;
  caseNumber?: string | undefined;
  release?: string | undefined;
  comparedWith?: string | undefined;
  createdOn?: string | undefined;
  simulation: boolean;
}

/** Names of the files as `report create` and `wydanie` write them. */
const MODELS = [
  ['raport-dla-klienta.json', 'realizacja wniosku osoby'],
  ['raport-zmiany.json', 'zmiany w danych projektu'],
  ['raport-wydania.json', 'zmiany w wydaniu'],
] as const;

/** Only for a folder whose files were checked before: nobody vouches for the words otherwise. */
export function identityOf(folder: string): ReportIdentity {
  const read = (name: string): Record<string, unknown> => {
    try {
      const v: unknown = JSON.parse(readFileSync(join(folder, name), 'utf8'));
      return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  };
  const text = (v: unknown): string | undefined =>
    typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
  const label = (v: unknown): string | undefined =>
    text((v as { label?: unknown } | null | undefined)?.label);
  const [file, kind] = MODELS.find(([name]) => existsSync(join(folder, name))) ?? [];
  const model = file === undefined ? {} : read(file);
  const manifest = read('manifest.json');
  return {
    client: text(model['client']),
    project: text(model['project']) ?? text(manifest['project']),
    kind,
    caseNumber: text(model['caseNumber']) ?? text(model['reference']),
    release: label(model['to']),
    comparedWith: label(model['from']) ?? label(model['comparedWith']),
    createdOn: text(model['createdOn']),
    simulation: model['simulation'] === true || manifest['simulation'] === true,
  };
}

/** One line each, only what the report says. `signedAt`: an instant that is already local time. */
export function identityLines(r: ReportIdentity, signedAt?: string): string[] {
  const compared = r.comparedWith === undefined ? '' : ` (porównano z: ${r.comparedWith})`;
  const line = (name: string, value: string | undefined): string[] =>
    value === undefined ? [] : [`  ${name}: ${printable(value)}`];
  return [
    ...line('klient', r.client ?? 'raport go nie podaje'),
    ...line('projekt', r.project),
    ...line('rodzaj', r.kind),
    ...line('sprawa', r.caseNumber),
    ...line('wydanie', r.release && r.release + compared),
    ...line('data raportu', r.createdOn),
    ...line('podpisano', signedAt && `${signedAt} (czas polski)`),
    ...(r.simulation ? ['  symulacja: to nie jest dokument wykonania'] : []),
  ];
}

const same = (a: string, b: string): boolean => {
  const plain = (s: string): string =>
    s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pl');
  return plain(a) === plain(b);
};

/** What was asked for and what lies there, when they differ. */
export function differencesPl(r: ReportIdentity, wanted: Wanted): string[] {
  return (
    [
      ['innego klienta', 'klienta', wanted.client, r.client],
      ['innej sprawy', 'sprawy', wanted.caseNumber, r.caseNumber],
      ['innego wydania', 'wydania', wanted.release, r.release],
    ] as const
  ).flatMap(([other, what, asked, found]) => {
    if (asked === undefined || (found !== undefined && same(asked, found))) return [];
    const about = `a pytasz o „${printable(asked)}”`;
    return found === undefined
      ? [`  ten raport nie podaje ${what}, ${about}`]
      : [`  to raport ${other}: „${printable(found)}”, ${about}`];
  });
}
