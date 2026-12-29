// `stonekeep ropa przetwarzajacy`: the record of a processor, GDPR Art. 30(2).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { main, type Io } from '../src/index.js';

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'stonekeep-procesor-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

async function record(...argv: string[]) {
  let out = '';
  let err = '';
  const io: Io = { stdout: (t) => (out += t), stderr: (t) => (err += t), cwd: dir, env: {} };
  const code = await main(['ropa', 'przetwarzajacy', ...argv, '--date', '2027-02-01'], io);
  return { code, out, err };
}

const FILE = `version: 1
processor:
  name: Pracownia Kodu sp. z o.o. (przykład)
  contact: ul. Przykładowa 1, Kraków
dpo: { name: Inspektor ochrony danych (przykład), contact: skrzynka inspektora w firmie }
securityMeasures: [szyfrowanie dysków i kopii zapasowych]
controllers:
  - id: rumianek
    name: Sklep medyczny Rumianek sp. z o.o. (przykład)
    contact: ul. Zmyślona 2, Wrocław
    processing: [utrzymanie i rozwój sklepu internetowego, hosting bazy danych]
    transfers:
      - { country: USA, safeguard: standardowe klauzule umowne 2021/914 }
  - id: wisla
    name: Sklep Wisła (przykład)
    contact: ul. Zmyślona 3, Toruń
    processing: [wsparcie techniczne z dostępem do panelu zamówień]
    securityMeasures: [dostęp tylko przez VPN klienta]
`;
const write = (text: string) => writeFileSync(join(dir, 'stonekeep.ropa-processor.yaml'), text);

describe('stonekeep ropa przetwarzajacy', () => {
  it('writes a starter file once, and the starter is a record with open points', async () => {
    expect((await record('--help')).out).toContain('art. 30 ust. 2 RODO');
    expect((await record('--init')).code).toBe(0);
    expect((await record('--init')).code).toBe(2);
    const first = await record('--strict');
    expect(first.code).toBe(1);
    expect(first.out).toContain('## Otwarte punkty');
    expect(first.err).toContain('administrator klient-1: zostało „TODO”');
    expect((await record()).code).toBe(0);
  });

  it('prints the four parts of Art. 30(2) for every controller', async () => {
    write(FILE);
    const r = await record('--strict');
    expect(r).toMatchObject({ code: 0, err: '' });
    expect(r.out).toContain('# Rejestr kategorii czynności przetwarzania');
    expect(r.out).toContain('Podstawa: art. 30 ust. 2 RODO');
    expect(r.out).toContain('Stan na dzień 2027-02-01');
    expect(r.out).not.toContain('Otwarte punkty');
    expect(r.out).toContain(
      '| Kategorie przetwarzań wykonywanych w imieniu administratora (lit. b) | utrzymanie i rozwój sklepu internetowego; hosting bazy danych |',
    );
    expect(r.out).toContain('(lit. c) | USA: standardowe klauzule umowne 2021/914 |');
    // the measures of one controller replace those of the whole record
    expect(r.out).toContain('(lit. d) | dostęp tylko przez VPN klienta |');
    expect(r.out).toContain('(lit. d) | szyfrowanie dysków i kopii zapasowych |');
    expect(r.out).toContain('Nie stwierdza zgodności z RODO');
    expect(r.out).not.toMatch(/[—–]/);
  });

  it('Art. 30(2)(c): safeguards are an open point only for a transfer under Art. 49(1) second subparagraph', async () => {
    // any other transfer without them is a note, and --strict passes
    write(
      FILE.replace(', safeguard: standardowe klauzule umowne 2021/914', '').replace(
        /^dpo:.*\n/m,
        '',
      ),
    );
    const plain = await record('--strict', '-o', 'rejestr.md');
    expect(plain.code).toBe(0);
    const text = readFileSync(join(dir, 'rejestr.md'), 'utf8');
    expect(text).toContain('## Uwagi');
    expect(text).toContain('Rejestr wymaga go tylko dla przekazań z art. 49 ust. 1 akapit drugi');
    expect(text).toContain('nie podano inspektora ochrony danych podmiotu przetwarzającego');

    write(FILE.replace(', safeguard: standardowe klauzule umowne 2021/914', ', art49Second: true'));
    const r = await record('--strict', '-o', 'rejestr.md');
    expect(r.code).toBe(1);
    expect(r.err).toContain('art. 49 ust. 1 akapit drugi RODO nie ma dokumentacji zabezpieczeń');
    const json = JSON.parse((await record('--format', 'json')).out) as { issues: string[] };
    expect(json.issues).toHaveLength(1);
  });

  it('a missing or broken file and wrong use end with 2', async () => {
    const none = await record();
    expect(none.code).toBe(2);
    expect(none.err).toContain('stonekeep ropa przetwarzajacy --init');
    write(
      FILE.replace('    processing: [wsparcie techniczne z dostępem do panelu zamówień]\n', ''),
    );
    expect((await record()).code).toBe(2);
    write(FILE.replace('id: wisla', 'id: rumianek'));
    expect((await record()).err).toContain('użyte dwa razy');
    write(FILE);
    expect((await record('--format', 'pdf')).code).toBe(2);
    expect((await record('cos')).code).toBe(2);
    expect((await record('--nieznana')).code).toBe(2);
  });
});
