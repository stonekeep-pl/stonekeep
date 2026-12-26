/** `discover` shows a person, not only a programmer, what the database holds: in Polish, with a legend. */
import { describe, expect, it } from 'vitest';
import type { DiscoveryResult } from '../../core/src/engine/index.js';
import { printDiscovery } from '../src/engine-commands.js';

type Table = DiscoveryResult['tables'][number];
const column = (name: string, category?: string, question?: true) => ({
  name,
  type: 'text',
  nullable: true,
  ...(category !== undefined
    ? {
        pii: {
          category,
          rule: 'r',
          source: 'rules' as const,
          ...(question ? { question: 'free_text' as const } : {}),
        },
      }
    : {}),
});
const table = (name: string, role: Table['role'], columns: Table['columns']): Table => ({
  name,
  primaryKey: ['id'],
  columns,
  role,
});
function said(tables: Table[], more: Partial<DiscoveryResult> = {}): string {
  let out = '';
  printDiscovery(
    {
      schema: 'public',
      subject: { table: 'klienci', key: 'id' },
      tables,
      foreignKeys: [],
      unmatchedDatamap: [],
      ...more,
    } as DiscoveryResult,
    { stdout: (t) => (out += t), stderr: (t) => (out += t), cwd: '.', env: {} },
  );
  return out;
}

const SHOP = [
  table('klienci', 'subject', [
    column('id'),
    column('email', 'contact'),
    column('uwagi', 'other', true),
  ]),
  table('adresy', 'subject-data', [column('ulica', 'location')]),
  table('faktury', 'retained', [column('nip', 'government_id')]),
  table('logi', 'excluded', []),
  table('newsletter', 'unrelated', [column('email', 'contact')]),
  table('produkty', 'unrelated', [column('nazwa')]),
];

describe('the text of discover', () => {
  it('names the table of the person, the role of every table and the kind of every column in Polish', () => {
    const text = said(SHOP);
    const lines = text.split('\n');
    expect(lines[0]).toBe(
      'Schemat „public”. Osobę opisuje tabela klienci, jej klucz to kolumna id.',
    );
    expect(lines[1]).toMatch(/^ {2}Tabela\s+Rola\s+Kolumny z danymi osobowymi$/);
    expect(text).toMatch(
      /^ {2}klienci\s+osoba\s+email \(dane kontaktowe\), uwagi \(inne dane o osobie\)\?$/m,
    );
    expect(text).toMatch(/^ {2}adresy\s+dane osoby\s+ulica \(adres i lokalizacja\)$/m);
    expect(text).toMatch(
      /^ {2}faktury\s+zostaje \(retain\)\s+nip \(numery urzędowe i dokumentów\)$/m,
    );
    expect(text).toMatch(/^ {2}logi\s+pominięta \(exclude\)$/m);
    expect(text).toMatch(/^ {2}produkty\s+bez powiązania$/m);
    // the columns stand under one another
    const at = (lines[1] ?? '').indexOf('Rola');
    expect((lines[2] ?? '').indexOf('osoba')).toBe(at);
    expect((lines[3] ?? '').indexOf('dane osoby')).toBe(at);
    expect((lines[6] ?? '').indexOf('bez powiązania')).toBe(at);
    expect(text).not.toMatch(/\bPII\b|subject-data|unrelated|retained\b|Schema "|:contact/);
  });

  it('explains the question mark and the tables that nothing ties to the person, only where they occur', () => {
    const text = said(SHOP);
    expect(text).toContain(
      'Znak „?”: nazwa kolumny nie rozstrzyga, czy to dane osobowe. Sprawdź sam.\n',
    );
    expect(text).toContain(
      'Bez powiązania z osobą, a z danymi osobowymi: newsletter. Usunięcie i kopia same ich nie obejmą.',
    );
    expect(text).toContain('tables.<tabela>.foreignKeys w stonekeep.connector.yaml');
    // a list of goods is no worry, and is not named as one
    expect(text).not.toMatch(/danymi osobowymi: [^.]*produkty/);

    const plain = said([
      table('klienci', 'subject', [column('email', 'contact')]),
      table('produkty', 'unrelated', [column('nazwa')]),
    ]);
    expect(plain).not.toContain('Znak „?”');
    expect(plain).not.toContain('Bez powiązania z osobą');
    expect(plain.trimEnd().split('\n')).toHaveLength(4);
  });

  it('a category that a person named is shown as typed, and a line ends without spaces', () => {
    const text = said([table('klienci', 'subject', [column('karta', 'lojalnosc')])]);
    expect(text).toContain('karta (lojalnosc)');
    for (const line of text.split('\n')) expect(line).toBe(line.trimEnd());
  });
});
