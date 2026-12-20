/**
 * The questions a plan has for a person, in the words of somebody who runs a shop: how many rows, and
 * what happens after each answer. The first answer is always the safe one (nothing more is deleted);
 * Enter and "tak" mean that one. Deleting has to be chosen.
 */
import type {
  ConfigDecision,
  CopyDecision,
  Decision,
  UncoveredTable,
} from '@stonekeep/core/engine';
import type { Io } from './index.js';

type Owner = Extract<Decision, { kind: 'owner' }>;
type Shared = Extract<Decision, { kind: 'shared' }>;
type Retention = Extract<Decision, { kind: 'retention' }>;
/** A question of a deletion or of a copy. */
export type Question = Decision | CopyDecision;

export interface SubjectKey {
  table: string;
  key: string;
}
/** An answer about a place without a link, for this one request. */
export interface PlaceAnswer {
  table: string;
  column: string;
  answer: 'hers' | 'not_hers';
}
export interface Answers {
  config: ConfigDecision[];
  places: PlaceAnswer[];
  /** Copy: tables where somebody did not know whose the rows are. For this one request. */
  unsure: string[];
}

/** `1 wiersz`, `3 wiersze`, `12 wierszy`. */
export const rowsPl = (n: number): string =>
  `${n} ${n === 1 ? 'wiersz' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'wiersze' : 'wierszy'}`;
/** `1 wiersz zostaje`, `3 wiersze zostają`, `12 wierszy zostaje`. */
export const rowsStayPl = (n: number): string =>
  `${rowsPl(n)} ${/wiersze$/.test(rowsPl(n)) ? 'zostają' : 'zostaje'}`;
/** `w 1 wierszu`, `w 5 wierszach`. */
const inRowsPl = (n: number): string => `w ${n} ${n === 1 ? 'wierszu' : 'wierszach'}`;
const RECORDS: Readonly<Record<Retention['record'], string>> = {
  accounting: 'dokumenty księgowe',
  medical: 'dokumentację medyczną',
};
const KEPT: Readonly<Record<Retention['record'], string>> = {
  accounting: 'Dokumenty księgowe',
  medical: 'Dokumentacja medyczna',
};

const sum = (list: readonly { rows: number }[]): number => list.reduce((n, x) => n + x.rows, 0);
/** `rzecz1: 1 wiersz, projekty2: 3 wiersze` */
const byTable = (list: readonly { table: string; rows: number }[]): string =>
  list.map((b) => `${b.table}: ${rowsPl(b.rows)}`).join(', ');
/** Rows of other tables that hang on these and share their fate, or nothing. */
const belowPl = (list: readonly { table: string; rows: number }[] | undefined): string =>
  list?.length
    ? ` Od nich zależ${sum(list) === 1 ? 'y' : 'ą'} ${rowsPl(sum(list))} w innych tabelach (${byTable(list)}).`
    : '';
const list = (names: readonly string[]): string => names.join(', ');
/** One number, several kinds of people: why her number is not enough here, and what can be done. */
export const kindsPl = (u: UncoveredTable): string =>
  u.kinds?.length
    ? ` Kolumna ${list(u.kinds)} mówi, z której tabeli jest ten numer, a są tu różne, więc ten sam numer może mieć ktoś inny. Takich wierszy nie usuwam ani nie kopiuję: sprawdź je ręcznie.`
    : '';
const quoted = (name: string): string =>
  /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `'${name.replaceAll("'", "''")}'`;

/** Rows that point to rows of hers by the name of a column, without a declared key. */
const hangs = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter((u) => u.reason === 'undeclared_link');
const hangPl = (u: UncoveredTable, forCopy: boolean): string => {
  const n = u.rows ?? 0;
  const [column = ''] = u.columns ?? [];
  return (
    `${u.table}: ${rowsPl(n)} ${/wiersze$/.test(rowsPl(n)) ? 'wskazują' : 'wskazuje'} przez ${column} wiersze tej osoby w tabeli ${u.parent ?? ''}${forCopy ? '' : ', które obejmuje plan'}. ` +
    `Baza nie ma tu klucza obcego: sądzę tak po nazwie kolumny i po równych wartościach (${u.parent ?? ''}.${u.match ?? ''}).`
  );
};

/** A copy: rows with her number in a column that does not say the row is hers, and with nobody else. */
export const onlyNamedPl = (u: UncoveredTable): string =>
  `${u.table}: ${rowsPl(u.rows ?? 0)}, w ${u.rows === 1 ? 'którym' : 'których'} ta osoba jest tylko wskazana (${list(u.columns ?? [])}).`;
const onlyNamed = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter((u) => u.reason === 'only_named');

/** Files, an index of words, tables this role may not read: a person has to look, once. */
const unseen = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter(
    (u) => u.reason === 'not_searched' && (u.why === 'type' || u.why === 'no_rights'),
  );
const unseenPl = (u: UncoveredTable): string =>
  `${u.table} (${list(u.columns ?? [])})${u.why === 'no_rights' ? ': ta rola nie może tu czytać' : ''}`;

const places = (uncovered: readonly UncoveredTable[]): UncoveredTable[] =>
  uncovered.filter(
    (u) =>
      ['looks_linked', 'other_schema', 'not_linked', 'free_form'].includes(u.reason) &&
      // Found in another schema: there is nothing to decide, only to delete there by hand.
      !(u.reason === 'other_schema' && u.rows !== undefined),
  );
/** Her e-mail, phone or key was really found there. */
const found = (u: UncoveredTable): boolean => (u.rows ?? 0) > 0 && (u.columns?.length ?? 0) > 0;

/** Rows nobody signed: the key to the row above says only where they are. */
const unsignedPl = (d: Shared): string => {
  const n = d.unsigned ?? 0;
  if (n === 0) return '';
  return n === d.rows
    ? ' Nic w nich nie mówi, kto je wpisał: łączy je z tą osobą tylko wiersz nadrzędny.'
    : ` W ${n} z nich nic nie mówi, kto je wpisał.`;
};
const sharedPl = (d: Shared): string =>
  `${rowsPl(d.rows)} tej osoby ${d.unsigned === d.rows ? 'może dotyczyć' : 'dotyczy'} też innych osób (${list(d.keys)}).${unsignedPl(d)}`;

const copyPl = (d: CopyDecision): string =>
  d.why === 'names_other'
    ? `${d.table}: ${rowsPl(d.rows)} tej osoby wskazuje też kogoś innego (${d.column}).`
    : d.why === 'unsigned'
      ? `${d.table}: ${rowsPl(d.rows)} pod wierszami tej osoby i nic nie mówi, kto je wpisał (${d.column}).`
      : `${d.table}: ${rowsPl(d.rows)} pod wierszami tej osoby, ale kolumna osoby (${d.column}) jest w nich pusta.`;
const withBelow = (d: CopyDecision): string =>
  d.below?.length ? ` i to, co od nich zależy: ${byTable(d.below)}` : '';
const COPY_WHY =
  'Kopia dla jednej osoby może naruszyć prawa innej, a bez tych wierszy będzie węższa. Decyduje administrator danych. Program nie udziela porady prawnej.';

/** Questions sorted by what a wrong answer would destroy: records, other people, the rest. */
const byHarm = (decisions: readonly Question[]) => ({
  records: decisions.filter((d): d is Retention => d.kind === 'retention'),
  shared: decisions.filter((d): d is Shared => d.kind === 'shared'),
  owner: decisions.filter((d): d is Owner => d.kind === 'owner'),
  copies: decisions.filter((d): d is CopyDecision => d.kind === 'copy'),
});

/** For a script or a log: what is open, what happens by itself, and lines for the config. */
export function printDecisions(
  decisions: readonly Question[],
  uncovered: readonly UncoveredTable[],
  subject: SubjectKey,
  io: Io,
  columnsOf: (table: string) => readonly string[] = () => [],
  /** The questions are about a copy: nothing is deleted. */
  forCopy = false,
): void {
  const { records, shared, owner, copies } = byHarm(decisions);
  const open = places(uncovered);
  if (decisions.length > 0)
    io.stdout(
      forCopy
        ? '\nZanim powstanie kopia, ktoś musi to rozstrzygnąć. Raz: odpowiedzi zostają w konfiguracji konektora.\n'
        : '\nZanim cokolwiek zostanie usunięte, ktoś musi to rozstrzygnąć. Raz: odpowiedzi zostają w konfiguracji konektora.\nPierwsza odpowiedź jest zawsze bezpieczna i tak liczy plan poniżej.\n',
    );
  for (const d of records)
    io.stdout(
      `  ${d.table}: ${rowsPl(d.rows)}, które wyglądają na ${RECORDS[d.record]}. Prawo zwykle każe je zachować.\n` +
        `    zachowaj: tables: { ${quoted(d.table)}: { retain: { reason: '${KEPT[d.record]}' } } }\n` +
        `    usuń:     tables: { ${quoted(d.table)}: { erase: 'dlaczego wolno' } }\n`,
    );
  for (const d of shared)
    io.stdout(
      `  ${d.table}: ${sharedPl(d)}${belowPl(d.below)}\n` +
        `    zostaw:   tables: { ${quoted(d.table)}: { sharedRows: { action: keep, reason: 'dlaczego' } } }\n` +
        `    usuń:     tables: { ${quoted(d.table)}: { sharedRows: { action: delete, reason: 'dlaczego wolno' } } }\n`,
    );
  if (copies.length > 0) io.stdout(`  ${COPY_WHY}\n`);
  for (const d of copies) {
    const line = (action: string, reason: string): string =>
      `tables: { ${quoted(d.table)}: { copyRows: [{ column: ${quoted(d.column)}, action: ${action}, reason: '${reason}' }] } }`;
    io.stdout(
      `  ${copyPl(d)}${d.below?.length ? ` Od nich zależy: ${byTable(d.below)}.` : ''}\n` +
        `    pomiń w kopii:   ${line('leave_out', 'dlaczego')}\n` +
        `    zostaw w kopii:  ${line('keep', 'dlaczego wolno')}\n`,
    );
  }
  for (const d of owner) {
    io.stdout(
      `  ${d.table}: ta osoba jest wpisana w kolumnie ${d.keys.map((k) => `${list(k.columns)} (${rowsPl(k.rows)})`).join(', ')}, ale nazwa nie mówi, że to jej dane.\n` +
        (forCopy
          ? `    to nie jej wiersze: tables: { ${quoted(d.table)}: { copyRows: [${d.keys.map((k) => `{ column: ${quoted(k.name)}, action: leave_out, reason: 'dlaczego' }`).join(', ')}] } }\n`
          : `    zostaw wiersze, usuń jej ślad: tables: { ${quoted(d.table)}: { owner: [${d.owned.map(quoted).join(', ')}] } }\n`),
    );
    for (const k of d.keys)
      io.stdout(
        `    to jej dane, ${forCopy ? 'do kopii' : 'usuń'} ${k.rows}:${' '.repeat(Math.max(1, 13 - String(k.rows).length))}tables: { ${quoted(d.table)}: { owner: [${[...d.owned, k.name].map(quoted).join(', ')}] } }${k.others > 0 ? `   (${k.others} z nich dotyczy też innych osób)` : ''}\n`,
      );
  }
  const closed = unseen(uncovered);
  if (closed.length > 0)
    io.stdout(
      `\nTu nie umiem szukać danych tej osoby. Dopóki nikt tego nie sprawdzi, ${forCopy ? 'kopia nie będzie pełna' : 'sprawy nie da się zamknąć'}. Jeśli nie ma tam danych osób:\n`,
    );
  for (const u of closed)
    io.stdout(
      `  ${unseenPl(u)}\n    ${
        u.why === 'no_rights'
          ? `unrelatedTables: { ${quoted(u.table)}: { reason: 'dlaczego', columns: [${columnsOf(u.table).map(quoted).join(', ')}] } }`
          : `tables: { ${quoted(u.table)}: { notSearched: [${(u.columns ?? []).map((c) => `{ column: ${quoted(c)}, reason: 'dlaczego' }`).join(', ')}] } }`
      }\n`,
    );
  const naming = onlyNamed(uncovered);
  if (naming.length > 0)
    io.stdout('\nCzyje to wiersze? Dopóki nikt nie odpowie, kopia nie będzie pełna:\n');
  for (const u of naming) {
    const column = quoted((u.columns ?? []).join('+'));
    for (const [said, action] of [
      ['to nie jej wiersze', 'leave_out'],
      ['do kopii', 'keep'],
    ] as const)
      io.stdout(
        `${action === 'leave_out' ? `  ${onlyNamedPl(u)}\n` : ''}    ${said}: tables: { ${quoted(u.table)}: { copyRows: [{ column: ${column}, action: ${action}, reason: 'dlaczego' }] } }\n`,
      );
  }
  const hanging = hangs(uncovered);
  if (hanging.length > 0)
    io.stdout(
      `\nWiersze bez zadeklarowanego klucza. Dopóki nikt ich nie oceni, ${forCopy ? 'kopia nie będzie pełna' : 'sprawy nie da się zamknąć'}:\n`,
    );
  for (const u of hanging) {
    const [column = ''] = u.columns ?? [];
    io.stdout(
      `  ${hangPl(u, forCopy)}\n` +
        `    ${forCopy ? 'należą do kopii' : 'mają iść razem z nimi'}: tables: { ${quoted(u.table)}: { foreignKeys: [{ column: ${quoted(column)}, references: ${quoted(`${u.parent ?? ''}.${u.match ?? ''}`)} }] } }\n` +
        `    ${forCopy ? 'to nie jej dane' : 'mają zostać'}: tables: { ${quoted(u.table)}: { keepRows: [{ column: ${quoted(column)}, reason: 'dlaczego' }] } }\n`,
    );
  }
  if (open.length > 0) {
    io.stdout(
      `\nMiejsca, których nic nie łączy z osobą. Dopóki nikt ich nie oceni, ${forCopy ? 'kopia nie będzie pełna' : 'sprawy nie da się zamknąć'}:\n`,
    );
    for (const u of open) {
      const columns = columnsOf(u.table);
      io.stdout(
        found(u)
          ? `  ${u.table}: ${inRowsPl(u.rows ?? 0)} jest wartość tej osoby (${list(u.columns ?? [])}).${kindsPl(u)}${belowPl(u.below)}\n`
          : `  ${u.table}${u.columns?.length ? ` (${list(u.columns)})` : ''}: sprawdź, czy są tu jej dane${kindsPl(u)}\n`,
      );
      const [column] = u.columns ?? [];
      if (u.kinds?.length && column !== undefined) {
        io.stdout(
          (found(u)
            ? `    sprawdzone, nie ma wśród nich jej wierszy: --place "${u.table}.${column}=not-hers"\n`
            : '') +
            `    jeśli ${list(u.kinds)} znaczy co innego, a numer jest zawsze z tabeli ${subject.table}, wpisz ręcznie: tables: { ${quoted(u.table)}: { owner: ${quoted(column)}, foreignKeys: [{ column: ${quoted(column)}, references: ${subject.table}.${subject.key} }] } }\n`,
        );
        continue;
      }
      for (const c of u.guess ?? [])
        io.stdout(
          `    kolumna ${c} nigdy nie wskazuje osoby: tables: { ${quoted(u.table)}: { notPerson: [{ column: ${quoted(c)}, reason: 'dlaczego' }] } }\n`,
        );
      if (
        u.reason === 'looks_linked' &&
        column !== undefined &&
        (u.match !== undefined || !found(u))
      )
        io.stdout(
          `    to jej dane: tables: { ${quoted(u.table)}: { ${u.keyed ? '' : `owner: ${quoted(column)}, `}foreignKeys: [{ column: ${quoted(column)}, references: ${subject.table}.${subject.key} }] } }\n`,
        );
      if (
        found(u) &&
        column !== undefined &&
        (u.reason === 'not_linked' || (u.reason === 'looks_linked' && u.match === undefined))
      )
        io.stdout(
          `    tylko w tej sprawie: --place "${u.table}.${column}=hers" (to jej dane, ${forCopy ? 'do kopii' : 'usuń'}) albo --place "${u.table}.${column}=not-hers"\n`,
        );
      if (columns.length > 0)
        io.stdout(
          `    to nie są dane tych osób: unrelatedTables: { ${quoted(u.table)}: { reason: 'dlaczego', columns: [${columns.map(quoted).join(', ')}] } }\n`,
        );
    }
  }
}

/** What somebody answered when there were far fewer rows. */
const earlierPl = (d: Decision): string =>
  d.before === undefined
    ? ''
    : ` Wcześniejsza odpowiedź „usuń" (${d.before.on}${d.before.reason !== undefined ? `, ${d.before.reason}` : ''}) dotyczyła ${d.before.rows === 1 ? '1 wiersza' : `${d.before.rows} wierszy`}, więc pytam jeszcze raz.`;

/** Ask everything at once, the most harmful first. The safe answer needs no thinking: Enter. */
export async function askDecisions(
  decisions: readonly Question[],
  uncovered: readonly UncoveredTable[],
  subject: SubjectKey,
  today: string,
  io: Io & { ask: NonNullable<Io['ask']> },
  columnsOf: (table: string) => readonly string[],
  /** An anonymization clears rows instead of deleting them. */
  clears = false,
  /** The questions are about a copy: nothing is deleted. */
  forCopy = false,
): Promise<Answers> {
  const remove = forCopy ? 'dodaj do kopii' : clears ? 'wyczyść' : 'usuń';
  const out: Answers = { config: [], places: [], unsure: [] };
  const { records, shared, owner, copies } = byHarm(decisions);
  const open = places(uncovered).filter(found);
  const blind = places(uncovered).filter((u) => !found(u));
  const told = `decyzja w terminalu ${today}`;
  const hanging = hangs(uncovered);
  const naming = onlyNamed(uncovered);
  const closed = unseen(uncovered);
  if (
    decisions.length +
      open.length +
      blind.length +
      hanging.length +
      naming.length +
      closed.length ===
    0
  )
    return out;

  /** The number of the answer. Anything unclear is asked again and then means the safe answer. */
  const choose = async (question: string, answers: readonly string[]): Promise<number> => {
    io.stdout(`\n${question}\n${answers.map((a, i) => `  ${i + 1}. ${a}\n`).join('')}`);
    for (let i = 0; i < 3; i++) {
      const answer = (await io.ask('Numer odpowiedzi (Enter = 1): ')).trim().toLowerCase();
      if (answer === '' || /^(?:t|tak|y|yes)$/.test(answer)) return 1;
      const n = /^\d+$/.test(answer) ? Number(answer) : 0;
      if (n >= 1 && n <= answers.length) return n;
      io.stdout(`Wpisz numer od 1 do ${answers.length}.\n`);
    }
    io.stdout(
      forCopy
        ? 'Przyjmuję odpowiedź 1, bo niczego nie dodaje do kopii.\n'
        : 'Przyjmuję odpowiedź 1, bo niczego więcej nie usuwa.\n',
    );
    return 1;
  };
  io.stdout(
    forCopy
      ? '\nKilka pytań o Twoją bazę, zanim powstanie kopia. Odpowiedź 1 niczego nie dodaje do kopii. Odpowiedzi o tabelach zostają w konfiguracji konektora, więc pytam o nie raz.\n'
      : '\nKilka pytań o Twoją bazę. Odpowiedź 1 jest zawsze bezpieczna: niczego więcej nie usuwa. Odpowiedzi o tabelach zostają w konfiguracji konektora, więc pytam o nie raz.\n',
  );

  for (const record of ['accounting', 'medical'] as const) {
    const these = records.filter((d) => d.record === record);
    if (these.length === 0) continue;
    const answer = await choose(
      `${these.map((d) => `${d.table} (${rowsPl(d.rows)})`).join(', ')}: to wygląda na ${RECORDS[record]}. Prawo zwykle każe je przechowywać przez lata.${these.map(earlierPl).join('')}`,
      [
        'Zachowaj je. Zniknie powiązanie z osobą; gdzie nie może być puste, zostaje też wpis osoby, a sprawa będzie otwarta.',
        `Nie trzeba ich przechowywać: usuń ${rowsPl(sum(these))}.`,
      ],
    );
    for (const { table, rows } of these)
      out.config.push(
        answer === 1
          ? { table, retain: KEPT[record] }
          : { table, erase: `Wolno usunąć, ${told}`, decided: { rows, on: today } },
      );
  }

  for (const d of shared) {
    const along = d.below?.length
      ? clears
        ? ` Razem z nimi zostaną wyczyszczone wiersze pod nimi: ${byTable(d.below)}.`
        : ` Razem z nimi mogą zniknąć wiersze pod nimi: ${byTable(d.below)}.`
      : '';
    const answer = await choose(`${d.table}: ${sharedPl(d)}${belowPl(d.below)}${earlierPl(d)}`, [
      'Zostaw te wiersze. Zniknie tylko powiązanie z tą osobą, jeśli może być puste. Sprawa zostanie otwarta.',
      `${clears ? 'Wyczyść' : 'Usuń'} ${rowsPl(d.rows)}, choć ${d.rows === 1 ? 'dotyczy' : 'dotyczą'} też innych osób.${along}`,
    ]);
    out.config.push({
      table: d.table,
      sharedRows: { action: answer === 1 ? 'keep' : 'delete', reason: told },
      ...(answer === 1 ? {} : { decided: { rows: d.rows, on: today } }),
    });
  }

  /** Whose rows are these, for a copy? Only a clear answer makes it complete. */
  const ONLY_NAMED = [
    'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze: kopia nie będzie pełna.',
    'To nie jej wiersze: ona tylko coś w nich zrobiła albo prowadziła. Zapamiętaj.',
    'Dodaj je do kopii. Zapamiętaj.',
  ];
  const settleNamed = (table: string, column: string, answer: number): void => {
    if (answer !== 1)
      out.config.push({
        table,
        copyRows: { column, action: answer === 3 ? 'keep' : 'leave_out', reason: told },
      });
  };
  for (const u of naming)
    settleNamed(
      u.table,
      (u.columns ?? []).join('+'),
      await choose(`${onlyNamedPl(u)} Czyje to wiersze?`, ONLY_NAMED),
    );

  const separately = async (d: Owner): Promise<void> => {
    const hers: Owner['keys'] = [];
    if (forCopy) {
      for (const k of d.keys)
        settleNamed(
          d.table,
          k.name,
          await choose(
            `${d.table}: ${rowsPl(k.rows)} ${/wiersze$/.test(rowsPl(k.rows)) ? 'łączą' : 'łączy'} z tą osobą kolumna ${list(k.columns)}.${earlierPl(d)}`,
            ONLY_NAMED,
          ),
        );
      // Whatever was not answered stays open in this copy. For a deletion nothing is decided here.
      out.unsure.push(d.table);
      return;
    }
    for (const k of d.keys) {
      const answer = await choose(
        `${d.table}: ${rowsPl(k.rows)} ${/wiersze$/.test(rowsPl(k.rows)) ? 'łączą' : 'łączy'} z tą osobą kolumna ${list(k.columns)}.${earlierPl(d)}`,
        [
          k.required
            ? 'Ta osoba jest w nich tylko wpisana: wiersze zostają razem z jej wpisem, bo ta kolumna nie może być pusta. Sprawa zostanie otwarta.'
            : 'Ta osoba jest w nich tylko wpisana: wiersze zostają, znika jej ślad.',
          `To jej własne dane: ${remove} ${rowsPl(k.rows)}.${k.others > 0 ? ` Inne osoby są wpisane w ${k.others} z nich: o to zapytam jeszcze raz.` : ''}`,
        ],
      );
      if (answer === 2) hers.push(k);
    }
    out.config.push({
      table: d.table,
      owner: [...d.owned, ...hers.map((k) => k.name)],
      ...(hers.length > 0 ? { decided: { rows: sum(hers), on: today } } : {}),
    });
  };
  const [first] = owner;
  if (first && owner.length === 1) await separately(first);
  else if (first) {
    const answer = await choose(
      `Ta osoba jest wpisana jeszcze w tych tabelach, ale nazwy kolumn nie mówią, że to jej dane (raczej: kto coś zrobił albo prowadził):\n${owner
        .map(
          (d) =>
            `     ${d.table}: ${d.keys.map((k) => `${list(k.columns)}, ${rowsPl(k.rows)}`).join('; ')}.${earlierPl(d)}\n`,
        )
        .join('')}Co z tymi wierszami?`,
      [
        forCopy
          ? 'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze: kopia nie będzie pełna.'
          : owner.some((d) => d.keys.some((k) => k.required))
            ? 'We wszystkich: wiersze zostają, znika jej ślad. Gdzie kolumna nie może być pusta, zostaje też jej wpis, a sprawa będzie otwarta.'
            : 'We wszystkich: wiersze zostają, znika jej ślad.',
        'Zapytaj o każdą tabelę osobno.',
      ],
    );
    if (answer === 1 && forCopy) out.unsure.push(...owner.map((d) => d.table));
    else if (answer === 1)
      for (const d of owner) out.config.push({ table: d.table, owner: [...d.owned] });
    else for (const d of owner) await separately(d);
  }

  const put = (d: CopyDecision, keep: boolean): void => {
    out.config.push({
      table: d.table,
      copyRows: { column: d.column, action: keep ? 'keep' : 'leave_out', reason: told },
    });
  };
  const oneCopy = async (d: CopyDecision): Promise<void> => {
    const answer = await choose(`${copyPl(d)}\n${COPY_WHY}`, [
      'Jeszcze nie wiem. Plik nie powstanie.',
      `Pomiń te wiersze${withBelow(d)}. Archiwum to zapisze, a Ty powiedz tej osobie, że część pominięto.`,
      `Zostaw je w kopii${withBelow(d)}.`,
    ]);
    if (answer !== 1) put(d, answer === 3);
  };
  const [copy] = copies;
  if (copy && copies.length === 1) await oneCopy(copy);
  else if (copy) {
    const answer = await choose(
      `Czy te wiersze mają trafić do kopii?\n${copies.map((d) => `     ${copyPl(d)}${d.below?.length ? ` Od nich zależy: ${byTable(d.below)}.` : ''}\n`).join('')}${COPY_WHY}`,
      [
        'Jeszcze nie wiem. Plik nie powstanie.',
        'Pomiń je wszystkie. Archiwum to zapisze, a Ty powiedz tej osobie, że część pominięto.',
        'Zostaw wszystkie w kopii.',
        'Zapytaj o każdą kolumnę osobno.',
      ],
    );
    if (answer === 4) for (const d of copies) await oneCopy(d);
    else if (answer !== 1) for (const d of copies) put(d, answer === 3);
  }

  const settleUnseen = (u: UncoveredTable): void => {
    if (u.why === 'no_rights')
      out.config.push({
        table: u.table,
        unrelated: {
          reason: `Sprawdzone, nie ma tu danych tych osób, ${told}`,
          columns: [...columnsOf(u.table)],
        },
      });
    else
      for (const column of u.columns ?? [])
        out.config.push({
          table: u.table,
          notSearched: { column, reason: `Sprawdzone, nie ma tu danych tych osób, ${told}` },
        });
  };
  if (closed.length > 0) {
    const one = closed.length === 1;
    const answer = await choose(
      `Tu nie umiem szukać danych tej osoby (pliki, indeksy wyszukiwania, tabele bez prawa odczytu):\n${closed.map((u) => `     ${unseenPl(u)}\n`).join('')}Czy są tam dane osób?`,
      [
        `Nie wiem. ${forCopy ? 'Kopia nie będzie pełna.' : 'Sprawa zostanie otwarta.'}`,
        `Sprawdzone: ${one ? 'nie ma tam' : 'nigdzie tam nie ma'} danych tych osób. Zapamiętaj.`,
        ...(one ? [] : ['Zapytaj o każde miejsce osobno.']),
      ],
    );
    if (answer === 2) closed.forEach(settleUnseen);
    if (answer === 3)
      for (const u of closed)
        if (
          (await choose(`${unseenPl(u)}. Czy są tam dane osób?`, [
            'Nie wiem.',
            'Sprawdzone: nie ma tam danych tych osób. Zapamiętaj.',
          ])) === 2
        )
          settleUnseen(u);
  }

  const settleHanging = (u: UncoveredTable, along: boolean): void => {
    const [column = ''] = u.columns ?? [];
    out.config.push(
      along
        ? { table: u.table, link: { column, references: `${u.parent ?? ''}.${u.match ?? ''}` } }
        : { table: u.table, keepRows: { column, reason: `Zostają, ${told}` } },
    );
  };
  const HANGING = forCopy
    ? [
        'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze.',
        'Należą do kopii. Zapamiętaj ten klucz: przy usuwaniu też pójdą razem.',
        'To nie są jej dane. Zapamiętaj: nie ma ich w kopii, a przy usuwaniu zostaną.',
      ]
    : [
        'Nie wiem. Wiersze zostają, sprawa zostanie otwarta.',
        `${clears ? 'Wyczyść' : 'Usuń'} je razem z nimi. Zapamiętaj ten klucz.`,
        'Zostaw je na stałe, to nie są dane tej osoby. Zapamiętaj, raport je wymieni.',
      ];
  const oneHanging = async (u: UncoveredTable): Promise<void> => {
    const answer = await choose(hangPl(u, forCopy), HANGING);
    if (answer !== 1) settleHanging(u, answer === 2);
  };
  const [loose] = hanging;
  if (loose && hanging.length === 1) await oneHanging(loose);
  else if (loose) {
    const answer = await choose(
      `Te wiersze wskazują wiersze tej osoby, choć baza nie ma tu kluczy obcych:\n${hanging.map((u) => `     ${hangPl(u, forCopy)}\n`).join('')}Co z nimi?`,
      [...HANGING, 'Zapytaj o każdą kolumnę osobno.'],
    );
    if (answer === 4) for (const u of hanging) await oneHanging(u);
    else if (answer !== 1) for (const u of hanging) settleHanging(u, answer === 2);
  }

  for (const u of open) {
    for (const column of u.columns ?? []) {
      if (u.kinds?.length) {
        const answer = await choose(
          `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${column} ma numer tej osoby.${kindsPl(u)}${belowPl(u.below)}`,
          [
            'Sprawdzę. Wiersze zostają, sprawa zostanie otwarta.',
            'Sprawdzone, nie ma wśród nich jej wierszy: wszystkie zostają, raport to zapisze.',
          ],
        );
        if (answer === 2) out.places.push({ table: u.table, column, answer: 'not_hers' });
        continue;
      }
      const key = u.reason === 'looks_linked' && u.match !== undefined;
      const id = u.reason === 'looks_linked' && !/mail$/i.test(column);
      const guess = u.guess?.includes(column) === true;
      // Her e-mail, phone or another value of hers alone: that never depends on the column.
      const telling = !guess && u.values?.includes(column) === true;
      const answer = await choose(
        (u.record !== undefined
          ? `Uwaga: to wygląda na ${RECORDS[u.record]}. Prawo zwykle każe je przechowywać przez lata.\n`
          : '') +
          (guess
            ? `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${column} ma numer tej osoby, ale jej nazwa nie mówi, że chodzi o osobę.`
            : telling
              ? `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${column} zawiera dane, które wskazują tylko tę osobę (np. jej e-mail, telefon albo numer), także wewnątrz dłuższego tekstu.`
              : id
                ? `${u.table}: ${inRowsPl(u.rows ?? 0)} kolumna ${column} ma numer tej osoby, ale baza nie mówi, że to ona.`
                : `${u.table}: ${inRowsPl(u.rows ?? 0)} jest ${/mail/i.test(column) ? 'jej adres e-mail' : 'jej numer telefonu'} (kolumna ${column}).`) +
          belowPl(u.below),
        [
          forCopy
            ? 'Nie wiem. Nie ma ich w kopii, a archiwum to zapisze.'
            : 'Nie wiem. Wiersze zostają, sprawa zostanie otwarta.',
          `To jej dane: ${remove} ${rowsPl(u.rows ?? 0)}.`,
          guess
            ? `Kolumna ${column} nigdy nie wskazuje osoby z tabeli ${subject.table}. Zapamiętaj.`
            : u.below?.length
              ? `To nie są jej dane, ani wiersze, które od nich zależą (${byTable(u.below)}): wszystkie zostają, raport to zapisze.`
              : forCopy
                ? 'To nie są jej dane: nie ma ich w kopii.'
                : 'To nie są jej dane: wiersze zostają, raport to zapisze.',
        ],
      );
      if (answer === 2 && key) {
        out.config.push({
          table: u.table,
          link: { column, references: `${subject.table}.${u.match ?? subject.key}` },
        });
        // With another key to the person, whose the rows are is a question of its own: it comes next.
        if (!u.keyed)
          out.config.push({
            table: u.table,
            owner: [column],
            decided: { rows: u.rows ?? 0, on: today },
          });
      } else if (answer === 3 && guess)
        out.config.push({
          table: u.table,
          notPerson: { column, reason: `To nie jest numer osoby, ${told}` },
        });
      else if (answer !== 1)
        out.places.push({ table: u.table, column, answer: answer === 2 ? 'hers' : 'not_hers' });
    }
  }
  const blindStays = forCopy
    ? 'Nie wiem, sprawdzę. Kopia będzie oznaczona jako niepełna.'
    : 'Nie wiem, sprawdzę. Sprawa zostanie otwarta.';
  const unrelated = (u: UncoveredTable): void => {
    const columns = columnsOf(u.table);
    if (columns.length > 0)
      out.config.push({
        table: u.table,
        unrelated: { reason: `Nie ma tu danych tych osób, ${told}`, columns },
      });
  };
  const where = (u: UncoveredTable): string =>
    `${u.table}${u.columns?.length ? ` (${list(u.columns)})` : ''}`;
  const oneByOne = async (u: UncoveredTable): Promise<void> => {
    const answer = await choose(
      `${where(u)}: nic nie łączy tej tabeli z osobą i nie umiem sprawdzić, czy są tu jej dane.`,
      [
        blindStays,
        `Nie ma tu danych osób z tabeli ${subject.table}. Zapamiętaj, dopóki tabela się nie zmieni.`,
      ],
    );
    if (answer === 2) unrelated(u);
  };
  const [only] = blind;
  if (only && blind.length === 1) await oneByOne(only);
  else if (only) {
    const answer = await choose(
      `Nic nie łączy tych tabel z osobą i nie umiem sprawdzić, czy są w nich jej dane:\n${blind.map((u) => `     ${where(u)}\n`).join('')}Co z nimi?`,
      [
        blindStays,
        `W żadnej nie ma danych osób z tabeli ${subject.table}. Zapamiętaj, dopóki tabele się nie zmienią.`,
        'Zapytaj o każdą osobno.',
      ],
    );
    if (answer === 2) blind.forEach(unrelated);
    if (answer === 3) for (const u of blind) await oneByOne(u);
  }
  return out;
}
