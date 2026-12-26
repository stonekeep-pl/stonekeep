/**
 * `stonekeep przejrzystosc`: links the data map to the privacy notice kept in the repository.
 *
 * Works on local files only: the notice, the data map, the policy, the record of processing, the
 * retention rules and `stonekeep.transparency.json`. Nothing is sent anywhere. Every decision needs
 * the role of the person who takes it (`--role`), and every change is added to the history.
 *
 * Exit codes: 0 done (or nothing open), 1 something is open (`rozbieznosci`, `zalegle`),
 * 2 an error: a missing or broken file, an unknown field, a conflicting decision.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  StonekeepError,
  errorMessage,
  loadConfig,
  ownFile,
  readDataMap,
  transparency as t,
  writeFileAtomic,
} from '@stonekeep/core';
import type { Io } from './index.js';
import { withNewNames } from './option-names.js';

const HELP = `stonekeep przejrzystosc: informacja o przetwarzaniu danych a mapa danych (alias: transparency)

Łączy zdania informacji (Markdown, HTML lub zwykły tekst w repozytorium) z polami mapy danych, celami,
odbiorcami i okresami przechowywania. Pracuje na plikach lokalnych i niczego nie wysyła.
Stonekeep tylko PROPONUJE powiązania z odwołań, które napisał autor informacji (\`tabela.kolumna\`).
Potwierdza je człowiek. Odpowiedź „nie ustalono" jest dozwolona i zostaje na liście otwartych spraw.

Użycie:
  stonekeep przejrzystosc import <plik> --release <oznaczenie> --role <rola>
                                                          Wczytaj wersję informacji
  stonekeep przejrzystosc zdania [wersja]                 Zdania wersji z ich identyfikatorami
  stonekeep przejrzystosc powiazania [--release <w>]      Powiązania i ich stan
  stonekeep przejrzystosc potwierdz <id> --role <rola>    Potwierdź powiązanie
  stonekeep przejrzystosc potwierdz --przeniesione --release <w> --role <rola>
                                                          Potwierdź naraz powiązania, których zdanie nie zmieniło się od wersji, w której je potwierdzono
  stonekeep przejrzystosc odrzuc <id> --role <rola>       Odrzuć powiązanie
  stonekeep przejrzystosc nie-ustalono <id> --role <rola> Zapisz „nie ustalono" (sprawa zostaje otwarta)
  stonekeep przejrzystosc powiaz <wersja> <zdanie> <pole> --role <rola> [--rodzaj cel|odbiorcy|okres|podstawa|inne]
                                                          Powiązanie dodane ręcznie (od razu potwierdzone)
  stonekeep przejrzystosc porownaj <wersja-A> <wersja-B>  Co się zmieniło między wersjami informacji
  stonekeep przejrzystosc rozbieznosci [--release <w>]    Kolejka rozbieżności (kod 1, gdy coś jest otwarte)
  stonekeep przejrzystosc zalegle [--date RRRR-MM-DD]     Zaległe zadania (kod 1, gdy coś jest po terminie)
  stonekeep przejrzystosc eksport [--out <plik.md>]       Proponowane zmiany informacji (Markdown, po polsku)
  stonekeep przejrzystosc przeglad <pole> --role <rola>   Zamknij ponowny przegląd pola
  stonekeep przejrzystosc po-przywroceniu --kopia <RRRR-MM-DD> --role <rola> [--pola a,b] [--due <data>]
                                                          Po odtworzeniu kopii zapasowej: ponowny przegląd pól
  stonekeep przejrzystosc historia                        Historia decyzji (kto, kiedy, co, poprzednia wartość)

Polecenie uruchom w folderze projektu. Opcje wspólne:
  -d, --datamap <plik>  Mapa danych (domyślnie z konfiguracji projektu: stonekeep-datamap.json)
  --stan <plik>         Plik z powiązaniami i historią (domyślnie stonekeep.transparency.json)
  --polityka <plik>     Polityka pól (domyślnie stonekeep.policy.yaml, jeśli jest)
  --rejestr <plik>      Rejestr czynności przetwarzania (domyślnie stonekeep.ropa.yaml, jeśli jest)
  --reguly <plik>       Reguły przechowywania (domyślnie stonekeep.retention.yaml albo retencja/reguly.yaml)
  --date <data>         Dzień, na który liczyć terminy (domyślnie dziś, strefa Europe/Warsaw)
  --json                Wynik maszynowy (powiazania, rozbieznosci, zalegle)
  --zmien --reason "…"   Zmiana wcześniejszej decyzji; stara wartość zostaje w historii

Rola w --role to rola (np. właściciel sklepu albo IOD, gdy tylko sprawdza zgodność), nie nazwisko i nie adres e-mail.
To narzędzie porównuje pliki. Nie ocenia, czy informacja jest zgodna z prawem.
`;

const OPTIONS = {
  projekt: { type: 'string' },
  datamap: { type: 'string', short: 'd' },
  stan: { type: 'string' },
  polityka: { type: 'string' },
  rejestr: { type: 'string' },
  reguly: { type: 'string' },
  release: { type: 'string' },
  format: { type: 'string' },
  role: { type: 'string' },
  uwaga: { type: 'string' },
  reason: { type: 'string' },
  zmien: { type: 'boolean', default: false },
  przeniesione: { type: 'boolean', default: false },
  rodzaj: { type: 'string' },
  kopia: { type: 'string' },
  pola: { type: 'string' },
  due: { type: 'string' },
  out: { type: 'string', short: 'o' },
  date: { type: 'string' },
  json: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h', default: false },
} as const;

const ASPECT_FLAGS: Readonly<Record<string, t.Aspect>> = {
  cel: 'purpose',
  odbiorcy: 'recipients',
  okres: 'retention',
  podstawa: 'legalBasis',
  inne: 'other',
};

interface Ctx {
  io: Io;
  root: string;
  statePath: string;
  now: Date;
  values: ReturnType<typeof parse>['values'];
}

function parse(args: readonly string[]) {
  return parseArgs({
    args: withNewNames('przejrzystosc', args),
    allowPositionals: true,
    strict: true,
    options: OPTIONS,
  });
}

const shown = (io: Io, p: string): string => relative(io.cwd, p) || p;

function readText(io: Io, file: string): { text: string; path: string } {
  const path = resolve(io.cwd, file);
  if (!existsSync(path)) {
    throw new StonekeepError('CONFIG', `Nie znaleziono pliku z informacją: ${file}`);
  }
  let buffer: Buffer;
  try {
    if (!statSync(path).isFile()) {
      throw new StonekeepError('CONFIG', `${file} nie jest plikiem.`);
    }
    buffer = readFileSync(path);
  } catch (error) {
    if (error instanceof StonekeepError) throw error;
    throw new StonekeepError('CONFIG', `Nie można odczytać pliku ${file}: ${errorMessage(error)}`);
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buffer), path };
  } catch {
    throw new StonekeepError(
      'CONFIG',
      `Plik ${file} nie jest zapisany w UTF-8. Zapisz go ponownie w UTF-8 i spróbuj jeszcze raz.`,
    );
  }
}

function loadMap(c: Ctx) {
  const v = c.values;
  const config = loadConfig(c.root, {
    datamapPath: v.datamap !== undefined ? resolve(c.io.cwd, v.datamap) : undefined,
  });
  return readDataMap(config.datamapPath);
}

function loadFacts(c: Ctx, map: ReturnType<typeof loadMap>) {
  const v = c.values;
  const pick = (flag: string | undefined, ...defaults: string[]): string | undefined => {
    if (flag !== undefined) {
      const p = resolve(c.io.cwd, flag);
      if (!existsSync(p)) throw new StonekeepError('CONFIG', `Nie znaleziono pliku: ${flag}`);
      return p;
    }
    return defaults.map((d) => resolve(c.root, d)).find((p) => existsSync(p));
  };
  return t.loadSources(map, {
    policy: pick(v.polityka, 'stonekeep.policy.yaml'),
    ropa: pick(v.rejestr, 'stonekeep.ropa.yaml'),
    retention: pick(v.reguly, 'stonekeep.retention.yaml', 'retencja/reguly.yaml'),
  });
}

const role = (c: Ctx): string => t.checkRole(c.values.role);
const out = (c: Ctx, text: string): void => c.io.stdout(text);
const need = (list: readonly string[], n: number, usage: string): void => {
  if (list.length !== n)
    throw new StonekeepError('CONFIG', `Użycie: stonekeep przejrzystosc ${usage}`);
};

function today(c: Ctx): string {
  return t.todayOf(c.now);
}

function cmdImport(c: Ctx, args: readonly string[]): number {
  need(args, 1, 'import <plik> --release <oznaczenie> --role <rola>');
  const file = args[0] as string;
  const who = role(c);
  const label = c.values.release;
  if (label === undefined) {
    throw new StonekeepError(
      'CONFIG',
      'Podaj oznaczenie wersji informacji: --release <oznaczenie>, np. --release 2026-03.',
    );
  }
  const format =
    c.values.format !== undefined
      ? (t.NOTICE_FORMATS as readonly string[]).includes(c.values.format)
        ? (c.values.format as t.NoticeFormat)
        : undefined
      : t.detectFormat(file);
  if (format === undefined) {
    throw new StonekeepError(
      'CONFIG',
      c.values.format !== undefined
        ? `Nieznany --format „${c.values.format}". Dozwolone: md, html, txt.`
        : `Nie rozpoznaję formatu pliku ${file}. Użyj rozszerzenia .md, .html lub .txt albo podaj --format md|html|txt.`,
    );
  }
  const { text } = readText(c.io, file);
  const map = loadMap(c);
  const result = t.importNotice(t.readState(c.statePath), {
    label,
    file: shown(c.io, resolve(c.io.cwd, file)).replace(/\\/g, '/'),
    format,
    text,
    map,
    now: c.now,
    role: who,
  });
  t.writeState(c.statePath, result.state);
  out(
    c,
    `Zaimportowano informację ${result.notice.id}: ${result.notice.statements.length} zdań.\n`,
  );
  out(
    c,
    `Proponowane powiązania z polami: ${result.proposals} (wszystkie „do potwierdzenia"; potwierdza człowiek).\n`,
  );
  if (result.previous !== undefined)
    out(
      c,
      `Poprzednia wersja: ${result.previous}. Porównanie: stonekeep przejrzystosc porownaj ${result.previous} ${result.notice.id}\n`,
    );
  if (result.reviewed.length > 0)
    out(
      c,
      `Zmiana okresu lub odbiorców w informacji otwiera ponowny przegląd pól: ${result.reviewed.join(', ')}\n`,
    );
  for (const u of result.unknownRefs)
    c.io.stderr(
      `uwaga: zdanie ${u.statement} odwołuje się do „${u.ref}", którego nie ma w mapie danych; odwołanie pominięto.\n`,
    );
  if (result.proposals === 0)
    c.io.stderr(
      'uwaga: nie zaproponowano żadnego powiązania. Stonekeep nie zgaduje pól z treści ani z nazw. Dopisz w zdaniach odwołania `tabela.kolumna` albo użyj: stonekeep przejrzystosc powiaz\n',
    );
  out(c, `Zapisano ${shown(c.io, c.statePath)}.\n`);
  return 0;
}

function cmdStatements(c: Ctx, args: readonly string[]): number {
  const state = t.readState(c.statePath);
  const notice = args[0] !== undefined ? t.findNotice(state, args[0]) : t.latestNotice(state);
  if (notice === undefined)
    throw new StonekeepError('CONFIG', 'Nie zaimportowano jeszcze żadnej informacji.');
  for (const s of notice.statements) {
    out(c, `[${s.id}] ${t.aspectName(s.kind)}  sekcja „${s.section}"\n    ${s.text}\n`);
    if (s.refs.length > 0) out(c, `    odwołania autora: ${s.refs.join(', ')}\n`);
  }
  return 0;
}

function cmdLinks(c: Ctx): number {
  const state = t.readState(c.statePath);
  if (c.values.json) {
    out(c, `${JSON.stringify(state.links, null, 2)}\n`);
    return 0;
  }
  out(c, t.renderLinksPl(state, c.values.release));
  return 0;
}

function cmdCarried(c: Ctx): number {
  const who = role(c);
  const label = c.values.release;
  if (label === undefined) {
    throw new StonekeepError('CONFIG', 'Podaj wersję informacji: --release <oznaczenie>.');
  }
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  let state = t.readState(c.statePath);
  t.findNotice(state, label);
  const ids = state.links
    .filter(
      (l) =>
        l.notice === label &&
        l.status === 'proposed' &&
        (l.note ?? '').includes('treść zdania bez zmian') &&
        map.fields.some((f) => f.id === l.field),
    )
    .map((l) => l.id);
  if (ids.length === 0) {
    throw new StonekeepError(
      'CONFIG',
      `W wersji ${label} nie ma powiązań przeniesionych z wcześniejszej wersji i czekających na potwierdzenie.`,
    );
  }
  for (const id of ids) {
    state = t.decideLink(state, {
      id,
      to: 'confirmed',
      role: who,
      now: c.now,
      note: c.values.uwaga,
      facts: facts.fields,
    }).state;
  }
  t.writeState(c.statePath, state);
  out(
    c,
    `Potwierdzono ${ids.length} powiązań przeniesionych z wcześniejszej wersji (zdania bez zmian), rola ${who}.\n`,
  );
  return 0;
}

function cmdDecide(
  c: Ctx,
  to: 'confirmed' | 'rejected' | 'undetermined',
  args: readonly string[],
): number {
  if (to === 'confirmed' && c.values.przeniesione) return cmdCarried(c);
  need(
    args,
    1,
    `${{ confirmed: 'potwierdz', rejected: 'odrzuc', undetermined: 'nie-ustalono' }[to]} <id> --role <rola>`,
  );
  const who = role(c);
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  const note = c.values.reason ?? c.values.uwaga;
  const result = t.decideLink(t.readState(c.statePath), {
    id: args[0] as string,
    to,
    role: who,
    now: c.now,
    note,
    change: c.values.zmien,
    facts: facts.fields,
  });
  if (result.unchanged) {
    out(c, `Powiązanie ${result.link.id} ma już decyzję „${t.statusPl(to)}". Bez zmian.\n`);
    return 0;
  }
  if (!map.fields.some((f) => f.id === result.link.field)) {
    throw new StonekeepError(
      'CONFIG',
      `Pole ${result.link.field} nie istnieje już w mapie danych; decyzji nie zapisano.`,
    );
  }
  t.writeState(c.statePath, result.state);
  out(c, `Powiązanie ${result.link.id}: ${t.statusPl(to)} (rola ${who}).\n`);
  if (to === 'undetermined')
    out(c, 'Sprawa zostaje otwarta i będzie widoczna w kolejce rozbieżności.\n');
  return 0;
}

function cmdLink(c: Ctx, args: readonly string[]): number {
  need(args, 3, 'powiaz <wersja> <zdanie> <pole> --role <rola>');
  const who = role(c);
  const aspect =
    c.values.rodzaj !== undefined
      ? (ASPECT_FLAGS[c.values.rodzaj] ??
        (() => {
          throw new StonekeepError(
            'CONFIG',
            `Nieznany --rodzaj „${c.values.rodzaj}". Dozwolone: ${Object.keys(ASPECT_FLAGS).join(', ')}.`,
          );
        })())
      : undefined;
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  const result = t.addLink(t.readState(c.statePath), {
    notice: args[0] as string,
    statement: args[1] as string,
    field: args[2] as string,
    aspect,
    role: who,
    now: c.now,
    map,
    facts: facts.fields,
    note: c.values.uwaga,
  });
  if (!result.unchanged) t.writeState(c.statePath, result.state);
  out(
    c,
    `Powiązanie ${result.link.id}: pole ${result.link.field} ↔ zdanie ${result.link.statement}, potwierdzone (rola ${who}).\n`,
  );
  return 0;
}

function cmdCompare(c: Ctx, args: readonly string[]): number {
  need(args, 2, 'porownaj <wersja-A> <wersja-B>');
  const state = t.readState(c.statePath);
  const diff = t.diffNotices(
    t.findNotice(state, args[0] as string),
    t.findNotice(state, args[1] as string),
  );
  out(c, c.values.json ? `${JSON.stringify(diff, null, 2)}\n` : t.renderDiffPl(diff));
  return 0;
}

function cmdQueue(c: Ctx): number {
  const state = t.readState(c.statePath);
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  const { notice, items } = t.computeQueue(state, {
    map,
    facts: facts.fields,
    ...(c.values.release !== undefined ? { notice: c.values.release } : {}),
  });
  out(
    c,
    c.values.json
      ? `${JSON.stringify({ notice: notice.id, items }, null, 2)}\n`
      : t.renderQueuePl(notice, items),
  );
  return items.length > 0 ? 1 : 0;
}

function cmdOverdue(c: Ctx): number {
  const state = t.readState(c.statePath);
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  const day = today(c);
  const items = t.computeOverdue(state, facts.dated, day);
  out(
    c,
    c.values.json ? `${JSON.stringify({ day, items }, null, 2)}\n` : t.renderOverduePl(items, day),
  );
  return items.length > 0 ? 1 : 0;
}

function cmdExport(c: Ctx): number {
  const state = t.readState(c.statePath);
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  const { notice, items } = t.computeQueue(state, {
    map,
    facts: facts.fields,
    ...(c.values.release !== undefined ? { notice: c.values.release } : {}),
  });
  const md = t.renderProposalsMarkdown(notice, items, today(c));
  if (c.values.out !== undefined) {
    const path = resolve(c.io.cwd, c.values.out);
    writeFileAtomic(path, md);
    out(c, `Zapisano ${shown(c.io, path)}: ${items.length} proponowanych zmian.\n`);
  } else out(c, md);
  return 0;
}

function cmdReview(c: Ctx, args: readonly string[]): number {
  need(args, 1, 'przeglad <pole> --role <rola>');
  const who = role(c);
  const map = loadMap(c);
  const facts = loadFacts(c, map);
  const state = t.closeReview(t.readState(c.statePath), {
    field: args[0] as string,
    role: who,
    now: c.now,
    facts: facts.fields,
    map,
    note: c.values.uwaga,
  });
  t.writeState(c.statePath, state);
  out(
    c,
    `Zamknięto przegląd pola ${args[0]} (rola ${who}). Obecne reguły i odbiorcy są teraz stanem odniesienia.\n`,
  );
  return 0;
}

function cmdRestore(c: Ctx, args: readonly string[]): number {
  need(args, 0, 'po-przywroceniu --kopia <RRRR-MM-DD> --role <rola>');
  const who = role(c);
  if (c.values.kopia === undefined) {
    throw new StonekeepError('CONFIG', 'Podaj datę kopii, którą przywrócono: --kopia RRRR-MM-DD.');
  }
  const map = loadMap(c);
  const pola = c.values.pola
    ?.split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '');
  const { state, fields } = t.registerRestore(t.readState(c.statePath), {
    backupDate: c.values.kopia,
    role: who,
    now: c.now,
    map,
    fields: pola,
    due: c.values.due,
  });
  t.writeState(c.statePath, state);
  out(
    c,
    `Przywrócenie kopii z dnia ${c.values.kopia}: ${fields.length} pól czeka na ponowny przegląd.\n`,
  );
  out(c, '\nCo dalej (Stonekeep nie wie, kogo usunięto po dacie kopii):\n');
  out(
    c,
    '  1. Ustal z dziennika wniosków, które osoby zażądały usunięcia po dacie kopii; ich dane mogły wrócić z kopią.\n',
  );
  out(
    c,
    '     Dziennik i wznowienie usuwania: https://github.com/stonekeep-pl/stonekeep/blob/main/packages/docs/wznowienie.md\n',
  );
  out(
    c,
    '  2. Oblicz plan przechowywania od nowa: stonekeep retention plan --rules <reguły> --facts <fakty>.\n',
  );
  out(
    c,
    '  3. Zamykaj przeglądy po kolei: stonekeep przejrzystosc przeglad <pole> --role <rola>.\n',
  );
  out(c, 'Lista: stonekeep przejrzystosc rozbieznosci\n');
  return 0;
}

function cmdHistory(c: Ctx): number {
  const state = t.readState(c.statePath);
  out(c, c.values.json ? `${JSON.stringify(state.history, null, 2)}\n` : t.renderHistoryPl(state));
  return 0;
}

/** Entry point used by `main`. Never throws for expected errors. */
export function runTransparencyCommand(
  argv: readonly string[],
  io: Io,
  nowOverride?: Date,
): number {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch (error) {
    io.stderr(`error: ${errorMessage(error)}\n\n${HELP}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [sub, ...args] = positionals;
  if (values.help || sub === undefined || sub === 'help') {
    io.stdout(HELP);
    return values.help || sub === 'help' ? 0 : 2;
  }
  try {
    const day = values.date;
    const now =
      nowOverride ??
      (day !== undefined ? new Date(`${t.checkDate(day, '--date')}T12:00:00Z`) : new Date());
    const root = resolve(io.cwd, values.projekt ?? '.');
    const c: Ctx = {
      io,
      root,
      now,
      values,
      statePath:
        values.stan !== undefined
          ? resolve(io.cwd, values.stan)
          : ownFile(root, resolve(root, t.TRANSPARENCY_FILENAME)),
    };
    switch (sub) {
      case 'import':
        return cmdImport(c, args);
      case 'zdania':
        return cmdStatements(c, args);
      case 'powiazania':
      case 'powiązania':
        return cmdLinks(c);
      case 'potwierdz':
      case 'potwierdź':
        return cmdDecide(c, 'confirmed', args);
      case 'odrzuc':
      case 'odrzuć':
        return cmdDecide(c, 'rejected', args);
      case 'nie-ustalono':
        return cmdDecide(c, 'undetermined', args);
      case 'powiaz':
      case 'powiąż':
        return cmdLink(c, args);
      case 'porownaj':
      case 'porównaj':
        return cmdCompare(c, args);
      case 'rozbieznosci':
      case 'rozbieżności':
        return cmdQueue(c);
      case 'zalegle':
      case 'zaległe':
        return cmdOverdue(c);
      case 'eksport':
        return cmdExport(c);
      case 'przeglad':
      case 'przegląd':
        return cmdReview(c, args);
      case 'po-przywroceniu':
      case 'po-przywróceniu':
        return cmdRestore(c, args);
      case 'historia':
        return cmdHistory(c);
      default:
        io.stderr(`error: nieznane polecenie „${sub}".\n\n${HELP}`);
        return 2;
    }
  } catch (error) {
    if (error instanceof StonekeepError) {
      io.stderr(`error: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}
