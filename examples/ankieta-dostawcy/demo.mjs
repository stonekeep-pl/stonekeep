#!/usr/bin/env node
// "Ankieta dostawcy": a corporate customer sends a security questionnaire; the supplier (the shop
// "Sklep Wisła", invented) fills it from what Stonekeep already knows. Facts of the tool and decisions
// of people stay apart. Half a year later evidence expires and the tool lowers the statuses by itself.
// Everything runs through the real CLI, on this computer. Data is invented.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const PROJEKT = join(HERE, 'projekt');

const IOD = 'inspektor ochrony danych';
const MAPA = 'właściciel mapy danych';
const IT = 'administrator IT';

/** Run the whole story into `out` (a new folder). Returns what happened, step by step. */
export async function runScenario({ main, qn, out, log = () => {} }) {
  const root = resolve(out);
  if (existsSync(root) && readdirSync(root).length > 0)
    throw new Error('Folder wyniku musi być nowy albo pusty.');
  mkdirSync(root, { recursive: true });
  const work = join(root, 'projekt');
  cpSync(PROJEKT, work, { recursive: true });
  const steps = [];

  const sk = async (date, args, expect = 0) => {
    let text = '';
    const io = {
      stdout: (t) => (text += t),
      stderr: (t) => (text += t),
      cwd: work,
      env: {},
    };
    const code = await main(['ankieta', ...args, ...(date ? ['--date', date] : [])], io);
    steps.push({ date, args, code, text });
    log(`$ stonekeep ankieta ${args.join(' ')}${date ? ` --date ${date}` : ''}\n${text}`);
    if (code !== expect)
      throw new Error(
        `Polecenie "ankieta ${args[0]}" zakończyło się kodem ${code}, oczekiwano ${expect}:\n${text}`,
      );
    return text;
  };
  const evidenceId = (title) => {
    const q = JSON.parse(readFileSync(join(work, 'stonekeep.ankieta.json'), 'utf8'));
    const hit = [...q.evidence].reverse().find((e) => e.title === title);
    if (!hit) throw new Error(`Nie ma dowodu „${title}”`);
    return hit.id;
  };

  // June: import the questionnaire, collect facts, add two documents of people, answer.
  const D1 = '2026-06-01';
  await sk(D1, [
    'import',
    'ankieta/kwestionariusz-dostawcy.csv',
    '--client',
    'Hurtownia Bałtyk Sp. z o.o. (przykład)',
    '--project',
    'Ankieta bezpieczeństwa dostawcy',
  ]);
  await sk(D1, ['zaproponuj']);
  await sk(D1, [
    'dowod',
    'ankieta/dowody/procedura-kopii-zapasowych.md',
    '--role',
    IT,
    '--valid-until',
    '2027-06-30',
    '--revision',
    '1.0',
    '--scope',
    'Opis wykonywania kopii zapasowych bazy sklepu',
    '--note',
    'Procedura opisuje dobowe kopie szyfrowane i przechowywanie 30 dni.',
  ]);
  await sk(D1, [
    'dowod',
    'ankieta/dowody/protokol-odtworzenia-z-kopii.md',
    '--role',
    IT,
    '--valid-until',
    '2026-09-30',
    '--revision',
    'protokół 2026-06',
    '--scope',
    'Próba odtworzenia bazy sklepu z kopii w środowisku testowym',
    '--note',
    'Protokół z próby odtworzenia z kopii zapasowej.',
  ]);
  const MAP = evidenceId('Mapa danych osobowych');
  const CHECK = evidenceId('Kontrola kodu względem mapy danych');
  const POLICY = evidenceId('Cele przetwarzania i właściciele pól');
  const RULES = evidenceId('Reguły przechowywania i usuwania');
  const CONN = evidenceId('Ustawienia usuwania danych w systemach');
  const PROC = evidenceId('procedura-kopii-zapasowych.md');
  const REST = evidenceId('protokol-odtworzenia-z-kopii.md');

  const answer = (id, status, role, extra = []) =>
    sk(D1, ['odpowiedz', id, '--status', status, '--role', role, ...extra]);
  const ev = (...ids) => ids.flatMap((i) => ['--evidence', i]);
  await answer('1', 'potwierdzone', MAPA, [
    ...ev(MAP),
    '--answer',
    'Dane identyfikacyjne i kontaktowe klientów sklepu, adresy dostawy oraz dane nabywców na fakturach. Lista pól jest w mapie danych.',
  ]);
  await answer('2', 'potwierdzone', MAPA, [
    ...ev(MAP, CHECK),
    '--answer',
    'Mapa jest sprawdzana poleceniem kontroli przy każdej zmianie schematu.',
  ]);
  await answer('3', 'częściowo', IOD, [
    ...ev(POLICY),
    '--answer',
    'Cel i właściciel są zapisane dla 6 z 8 pól; dwa pola na fakturach czekają na uzupełnienie.',
  ]);
  await answer('4', 'brak dowodu', IOD, ['--note', 'Rejestr czynności jest w przygotowaniu.']);
  await answer('5', 'wymaga przeglądu', IOD, [
    '--note',
    'Zakres pól do przeglądu po uzupełnieniu celów.',
  ]);
  await answer('6', 'wymaga przeglądu', IOD, [
    ...ev(RULES),
    '--note',
    'Okresy w regułach są przykładowe i nie zostały potwierdzone.',
  ]);
  await answer('7', 'częściowo', IOD, [
    ...ev(RULES, CONN),
    '--answer',
    'Plan usuwania istnieje i działa w środowisku testowym; okresy czekają na potwierdzenie.',
  ]);
  await answer('8', 'brak dowodu', IOD);
  await answer('9', 'częściowo', IOD, [
    ...ev(CONN),
    '--answer',
    'Płatności obsługują PayU i Przelewy24. Pełny wykaz podmiotów przetwarzających nie jest jeszcze zebrany.',
  ]);
  await answer('10', 'brak dowodu', IOD, ['--note', 'Umowy powierzenia do zebrania.']);
  await answer('11', 'brak dowodu', IOD);
  await answer('12', 'częściowo', IOD, [
    ...ev(POLICY),
    '--answer',
    'Właściciele pól są zapisani; wykazu kont z uprawnieniami jeszcze nie ma.',
  ]);
  await answer('14', 'brak dowodu', IOD);
  await answer('15', 'potwierdzone', IT, [
    ...ev(PROC),
    '--answer',
    'Kopie bazy sklepu wykonywane są raz na dobę.',
  ]);
  await answer('16', 'potwierdzone', IT, [
    ...ev(REST),
    '--answer',
    'Odtworzenie sprawdzono w czerwcu 2026 na środowisku testowym.',
  ]);
  await answer('17', 'brak dowodu', IOD);
  await answer('18', 'brak dowodu', IOD);
  await answer('19', 'częściowo', IOD, [
    ...ev(RULES, CONN),
    '--answer',
    'Usunięcie jednej osoby jest zautomatyzowane w bazie i w PayU; krok w Przelewy24 jest ręczny.',
  ]);
  await answer('20', 'brak dowodu', IOD);
  // The tool refuses a confirmation without evidence: this is a rule, not a courtesy.
  await sk(D1, ['odpowiedz', '4', '--status', 'potwierdzone', '--role', IOD], 2);

  // The sheet goes to a person, comes back edited, and is read again. History is kept.
  const sheet = join(work, 'ankieta', 'ankieta-do-uzupelnienia.csv');
  await sk(D1, ['eksport', '--format', 'csv', '-o', 'ankieta/ankieta-do-uzupelnienia.csv']);
  const grid = qn.parseCsv(readFileSync(sheet, 'utf8'));
  const head = grid[0];
  const col = (name) => head.indexOf(name);
  const edit = (id, cells) => {
    const row = grid.find((r) => r[0] === id);
    for (const [name, value] of Object.entries(cells)) row[col(name)] = value;
  };
  edit('13', {
    Status: 'brak dowodu',
    Uwagi: 'Logowanie wieloskładnikowe zaplanowane na trzeci kwartał.',
  });
  edit('5', { Odpowiedź: 'Zakres pól ustalamy przy przeglądzie celów.' });
  edit('8', { Status: 'potwierdzone' }); // no evidence: the tool must reject this row
  writeFileSync(sheet, qn.emitCsv(grid));
  await sk(D1, ['import', 'ankieta/ankieta-do-uzupelnienia.csv', '--role', IOD], 1);

  // December: the evidence has expired; the tool lowers statuses by itself, then the facts are collected again.
  const D2 = '2026-12-17';
  await sk(D2, ['status']);
  await sk(D2, ['zaproponuj']);
  const MAP2 = evidenceId('Mapa danych osobowych');
  const CHECK2 = evidenceId('Kontrola kodu względem mapy danych');
  const POLICY2 = evidenceId('Cele przetwarzania i właściciele pól');
  const answer2 = (id, status, role, extra = []) =>
    sk(D2, ['odpowiedz', id, '--status', status, '--role', role, ...extra]);
  await answer2('1', 'potwierdzone', MAPA, ev(MAP2));
  await answer2('2', 'potwierdzone', MAPA, ev(MAP2, CHECK2));
  await answer2('3', 'częściowo', IOD, ev(POLICY2));
  await answer2('12', 'częściowo', IOD, ev(POLICY2));

  await sk(D2, ['eksport', '--format', 'xlsx', '-o', 'ankieta/ankieta-wypelniona.xlsx']);
  await sk(D2, ['pakiet', '-o', '../pakiet', '--zip']);
  const verified = await sk(D2, ['weryfikuj', '../pakiet']);
  return { root, work, steps, package: join(root, 'pakiet'), verified };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--out');
  const out = i > 0 ? process.argv[i + 1] : 'ankieta-wynik';
  const { main } = await import(
    pathToFileURL(resolve(HERE, '../../packages/cli/dist/index.js')).href
  );
  const { questionnaire: qn } = await import(
    pathToFileURL(resolve(HERE, '../../packages/core/dist/index.js')).href
  );
  const result = await runScenario({ main, qn, out, log: (t) => process.stdout.write(`${t}\n`) });
  process.stdout.write(`\nGotowe. Pakiet dla klienta: ${join(result.root, 'pakiet')}\n`);
}
