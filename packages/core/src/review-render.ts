/**
 * Renders a data-map review for people who have no access to personal data: a pull request
 * reviewer or the IOD. Identifiers, categories and locations only. Stonekeep asks questions; it never
 * names a legal basis or concludes that something is lawful or not.
 */
import {
  REVIEW_NOTES,
  byReviewPriority,
  oneQuestionPerField,
  printable,
  reviewPriority,
  type ReviewFinding,
  type ReviewNote,
  type ReviewResult,
  type ReviewRule,
} from './review-types.js';

export interface ReviewRenderOptions {
  /** Human label of the base, e.g. `main` or a short SHA. */
  baseLabel: string;
  /** False when the base version had no data map yet (first introduction). Default true. */
  baseHadMap?: boolean | undefined;
  /** Policy file name used in the instructions. */
  policyFile?: string | undefined;
  /** How the reader starts the program, e.g. `npx @stonekeep/cli@1.2.3`. Default `stonekeep`. */
  command?: string | undefined;
}

/** Rows of the table. Findings of the first four priorities are shown even above this number. */
const MAX_ROWS = 50;
/** GitHub drops a step summary above 1 MiB as a whole, so the table stops well before that. */
const MAX_TABLE_BYTES = 700 * 1024;
const MAX_ID = 120;
const MAX_ITEMS = 10;

/** Untrusted text inside a code span: no backtick, pipe or line break can end the span or the cell. */
export function escapeCode(value: string): string {
  const flat = printable(value).replace(/\s+/g, ' ').trim();
  const short = flat.length > MAX_ID ? `${flat.slice(0, MAX_ID)}…` : flat;
  // a backslash before the pipe would escape our own backslash
  return `\`${short
    .replace(/`/g, "'")
    .replace(/(\\*)\|/g, (_, slashes: string) => `${'⧵'.repeat(slashes.length)}\\|`)}\``;
}

interface Phrase {
  /** Short description of what changed. */
  change: string;
  /** Used instead of `change` when the finding carries values. */
  changeWithValues?: string;
  /** Question for the owner; `{f}` field, `{b}` before, `{a}` after, already escaped. */
  question: string;
  /** Plain Polish sentence for SARIF, without Markdown. */
  title: string;
}

export const REVIEW_PHRASES: Readonly<Record<ReviewRule, Phrase>> = {
  'field-added': {
    change: 'nowe pole z danymi osobowymi',
    question: 'Do czego potrzebne jest pole {f}?',
    title: 'Nowe pole z danymi osobowymi',
  },
  'decision-missing': {
    change: 'brak celu lub właściciela w polityce',
    question: 'Jaki jest cel przetwarzania pola {f} i kto za nie odpowiada?',
    title: 'Brak celu lub właściciela pola w polityce',
  },
  'meaning-changed': {
    change: 'zmieniło się znaczenie pola ({b} → {a})',
    question: 'Czy zmiana znaczenia pola {f} jest zamierzona i czy zapis w polityce nadal pasuje?',
    title: 'Pole zmieniło znaczenie',
  },
  'decision-changed': {
    change: 'zmieniono cel, właściciela, czynność, okres lub informację dla osób',
    changeWithValues: 'zmieniono uzgodnioną kategorię lub termin przeglądu: {b} → {a}',
    question: 'Co uzasadnia zmianę decyzji dla pola {f}?',
    title: 'Zmieniono decyzję dotyczącą pola',
  },
  'policy-changed': {
    change: 'zmieniono zasady kontroli: {b} → {a}',
    question: 'Kto zatwierdził zmianę {f} w zasadach kontroli i z jakiego powodu?',
    title: 'Zmieniono zasady kontroli (reguły blokujące, wyjątek lub ustawienia skanowania)',
  },
  'recipient-added': {
    change: 'nowy odbiorca: {a}',
    question: 'Czy {a} ma dostawać {f} i na jakiej umowie?',
    title: 'Nowy odbiorca pola',
  },
  'recipient-removed': {
    change: 'odbiorca usunięty: {b}',
    question: 'Czy {b} przestał dostawać {f} i co z danymi, które już u niego są?',
    title: 'Odbiorca przestał dostawać pole',
  },
  'possible-rename': {
    change: 'możliwa zmiana nazwy: {b} → {a}',
    question: 'Czy {a} to to samo pole co {b}? Jeśli tak, przenieś decyzję w polityce.',
    title: 'Możliwa zmiana nazwy pola',
  },
  'field-removed': {
    change: 'pole zniknęło',
    question: 'Co się stało z danymi dotychczas zapisanymi w {f}?',
    title: 'Pole zostało usunięte',
  },
  'review-overdue': {
    change: 'minął termin przeglądu {b}',
    question: 'Czy decyzja dla {f} nadal obowiązuje?',
    title: 'Minął termin przeglądu decyzji',
  },
  'exception-expired': {
    change: 'wygasł wyjątek {b}',
    question: 'Czy wyjątek dla {f} przedłużyć (z uzasadnieniem), czy usunąć?',
    title: 'Wygasł wyjątek w polityce',
  },
  'policy-dangling': {
    change: 'polityka wskazuje coś, czego nie ma w mapie',
    question: 'Czy wpis {f} w polityce usunąć, czy poprawić jego nazwę?',
    title: 'Polityka wskazuje nieistniejące pole lub czynność',
  },
};

const HIDDEN_BY = {
  settings: 'ukryte zmianą ustawień',
  marker: 'ukryte nowym znacznikiem stonekeep-ignore',
} as const;

function phraseOf(f: ReviewFinding): { change: string; question: string } {
  const p = REVIEW_PHRASES[f.rule];
  if (f.hiddenBy) {
    const change =
      f.rule === 'field-removed' ? 'pole zniknęło z mapy, ale jest w kodzie' : p.change;
    if (f.isNew)
      return {
        change: `${REVIEW_PHRASES['field-added'].change}, ${HIDDEN_BY[f.hiddenBy]}, bez celu lub właściciela`,
        question:
          'Dlaczego pole {f} ma być pominięte w mapie? Do czego jest potrzebne i kto za nie odpowiada?',
      };
    return {
      change: `${change}, ${HIDDEN_BY[f.hiddenBy]}`,
      question:
        f.rule === 'decision-missing' ? p.question : 'Dlaczego pole {f} ma być pominięte w mapie?',
    };
  }
  if (f.isNew)
    return {
      change: 'nowe pole z danymi osobowymi, bez celu lub właściciela',
      question: 'Do czego potrzebne jest pole {f} i kto za nie odpowiada?',
    };
  const hasValues = Boolean(f.before ?? f.after);
  if (f.rule === 'policy-changed' && f.fieldId.startsWith('unreadable:')) {
    return {
      change: 'poprzedniej wersji pliku nie dało się odczytać',
      question: 'Czy nowa wersja pliku jest kompletna? Porównaj ją ręcznie z poprzednią ({f}).',
    };
  }
  if (f.rule === 'policy-changed' && f.fieldId.startsWith('unmatched:')) {
    return {
      change: 'nie wiadomo, z którą wersją bazową porównać ten projekt',
      question:
        'Czy to nowy projekt, czy przeniesiony? Dla nowego dodajcie najpierw plik polityki osobnym pull requestem, dla przeniesionego usuńcie starą mapę.',
    };
  }
  if (f.fieldId.startsWith('connector:') && f.rule === 'recipient-added') {
    return {
      change: 'nowy system zewnętrzny, konfiguracja nie wskazuje pól: {a}',
      question: 'Jakie dane dostaje {a} i na jakiej umowie?',
    };
  }
  if (f.rule === 'policy-changed' && !hasValues) {
    return { change: 'zmieniono zasady kontroli: ustawienia skanowania', question: p.question };
  }
  return { change: (hasValues && p.changeWithValues) || p.change, question: p.question };
}

function fill(template: string, f: ReviewFinding): string {
  const values: Record<string, string | undefined> = { f: f.fieldId, b: f.before, a: f.after };
  // One pass with a function: `$&` or `{a}` inside an identifier is text, not a pattern.
  return template.replace(/\{([fba])\}/g, (_, key: string) => {
    const value = values[key];
    return value ? escapeCode(value) : '—';
  });
}

/** Polish plural: 1 pozycja, 2 pozycje, 5 pozycji, 12 pozycji, 22 pozycje. */
function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const last = n % 10;
  const teen = n % 100 >= 12 && n % 100 <= 14;
  return last >= 2 && last <= 4 && !teen ? few : many;
}

function noteText(
  note: ReviewNote,
  quote: (item: string) => string,
  command = 'stonekeep',
): string {
  const n = note.items.length;
  const rest = n - MAX_ITEMS;
  const items =
    note.items.slice(0, MAX_ITEMS).map(quote).join(', ') + (rest > 0 ? ` i jeszcze ${rest}` : '');
  switch (note.code) {
    case 'map-outdated':
      return (
        `Mapa danych jest nieaktualna: w kodzie ${plural(n, 'jest', 'są', 'jest')} ${n} ` +
        `${plural(n, 'pole z danymi osobowymi, którego', 'pola z danymi osobowymi, których', 'pól z danymi osobowymi, których')} ` +
        `w niej nie ma: ${items}. Uruchom „${command} scan” i dodaj do pull requesta każdy plik, który zapisze: mapę, a razem z nią stonekeep-files.json, jeśli projekt go ma. ` +
        'Do tego czasu to porównanie jest niepełne.'
      );
    case 'map-stale':
      return `Mapa danych jest nieaktualna: wymienia pola, których nie ma już w kodzie: ${items}. Uruchom „${command} scan”.`;
    case 'map-category-differs':
      return `Mapa podaje inną kategorię niż skaner: ${items}. Sprawdź, czy to celowe.`;
    case 'scan-incomplete':
      return `Części plików nie udało się odczytać, więc przegląd nie obejmuje całego kodu: ${items}.`;
    case 'base-unreadable':
      return `W wersji bazowej uszkodzone są pliki: ${items}. Nie wiadomo, co się w nich zmieniło. Porównaj je ręcznie.`;
    case 'base-map-moved':
      return `W wersji bazowej mapa była w innym miejscu: ${items}. Porównano z tamtą mapą.`;
    case 'map-incomplete':
      return `Mapę danych (${items}) zapisał skan, który nie odczytał albo nie ocenił wszystkich plików schematu, więc może w niej brakować pól. Uruchom „stonekeep scan”, usuń przyczyny, które wymieni, i zatwierdź pełną mapę.`;
    case 'base-map-outside':
      return `Mapa danych leży poza repozytorium (${items}), więc nie ma wcześniejszej wersji. Porównano schematy obu wersji.`;
    case 'base-map-elsewhere':
      return (
        `W wersji bazowej są już mapy lub polityki Stonekeep: ${items}. Nie wiadomo, które dotyczą tego projektu, ` +
        'więc pól nie porównano, a obowiązują reguły blokujące ze wszystkich tych polityk. ' +
        'Jeśli projekt jest nowy: dodajcie najpierw stonekeep.policy.yaml do jego katalogu osobnym pull requestem, a po jego scaleniu ponówcie sprawdzenie. ' +
        'Jeśli został przeniesiony: usuńcie starą mapę z poprzedniego katalogu.'
      );
    case 'base-rules-adopted':
      return `Projekt przeniesiono, a w wersji bazowej są też inne polityki: ${items}. Nie ma pewności, która go dotyczyła, więc obowiązują także ich reguły blokujące.`;
    case 'base-name-unclear':
      return `Nazwy z wcześniejszej mapy pasują dziś do kilku pól: ${items}. Nie wiadomo, o które chodziło, więc wszystkie te pola są pokazane jako nowe.`;
    case 'policy-misplaced':
      return `Plik ${items} nie jest czytany. Przenieś go do katalogu projektu, obok stonekeep.config.json.`;
    case 'rules-newer':
      return `Ta gałąź jest starsza niż gałąź bazowa, która blokuje już także: ${items}. Te reguły tu jeszcze nie działają. Zaktualizuj gałąź.`;
    case 'base-is-head':
      return `Porównano wersję z nią samą (${items}): wersja podana w --base to ta, na której teraz pracujesz. To porównanie pokaże więc tylko zmiany, których jeszcze nie zapisano w repozytorium (bez git commit). Żeby sprawdzić wcześniejsze zmiany, podaj starszą wersję, np. --base HEAD~1 albo poprzedni tag.`;
  }
}

/** Polish message for one finding or warning, plain text (SARIF, terminal, annotations). */
export function reviewMessage(f: ReviewFinding | ReviewNote): string {
  if ('code' in f) return noteText(f, printable);
  const hidden = f.hiddenBy ? `, ${HIDDEN_BY[f.hiddenBy]}` : '';
  const parts = [`${REVIEW_PHRASES[f.rule].title}${hidden}: "${printable(f.fieldId)}"`];
  if (f.before || f.after) {
    parts.push(`(${printable(f.before ?? '—')} → ${printable(f.after ?? '—')})`);
  }
  if (f.isNew) parts.push('(nowe pole z danymi osobowymi)');
  return `${parts.join(' ')}. ${f.blocking ? 'Blokuje zmianę.' : 'Pytanie do właściciela.'}`;
}

function howToAnswer(policyFile: string, unmatched: boolean): string[] {
  return [
    '### Jak odpowiedzieć',
    '',
    unmatched
      ? `- Nowy projekt: dodajcie najpierw ${escapeCode(policyFile)} do jego katalogu osobnym pull requestem i scalcie go. Przeniesiony projekt: usuńcie starą mapę z poprzedniego katalogu.`
      : `- Uzupełnij decyzję w ${escapeCode(policyFile)} w tym samym pull requeście (cel, właściciel, odbiorcy) albo usuń pole z kodu.`,
    '- Wyjątek od reguły, która już obowiązuje, zadziała dopiero po scaleniu pull requesta, w którym go dodano. Najpierw zatwierdźcie sam wyjątek.',
    '- Decyzją jest zatwierdzenie pull requesta przez właściciela kodu. Stonekeep tylko zadaje pytania; nie ocenia, czy dane wolno przetwarzać.',
  ];
}

function countByRule(findings: readonly ReviewFinding[]): [ReviewRule, number][] {
  const counts = new Map<ReviewRule, number>();
  for (const f of findings) counts.set(f.rule, (counts.get(f.rule) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function row(f: ReviewFinding): string {
  const p = phraseOf(f);
  const where = f.location ? escapeCode(`${f.location.file}:${f.location.line}`) : '—';
  return `| ${escapeCode(f.fieldId)} | ${fill(p.change, f)} | ${fill(p.question, f)} | ${where} | ${f.blocking ? 'blokuje' : 'pytanie'} |`;
}

const kinds = (findings: readonly ReviewFinding[]): string =>
  countByRule(findings)
    .map(([rule, n]) => `${REVIEW_PHRASES[rule].title}: ${n}`)
    .join('; ');

/** Rows in the given order while they fit. Important rows that do not fit are announced first. */
function table(findings: readonly ReviewFinding[], total: number, command: string): string[] {
  const rows: string[] = [];
  let bytes = 0;
  for (const f of findings) {
    const text = row(f);
    bytes += Buffer.byteLength(text) + 1;
    if (bytes > MAX_TABLE_BYTES) break;
    rows.push(text);
  }
  const cut = findings.slice(rows.length).filter((f) => reviewPriority(f) < 4);
  return [
    ...(cut.length > 0
      ? [
          `**Tabela nie mieści wszystkich ważnych pozycji (pokazano ${rows.length} z ${total}).** Brakuje: ${kinds(cut)}. Przejrzyj raport SARIF albo wynik \`${command} check --base\`.`,
          '',
        ]
      : []),
    '| Pole | Co się zmieniło | Pytanie do właściciela | Plik:linia | Status |',
    '| --- | --- | --- | --- | --- |',
    ...rows,
  ];
}

/** Compact Polish summary of a review for a pull request or `$GITHUB_STEP_SUMMARY`. */
export function renderReviewMarkdown(result: ReviewResult, options: ReviewRenderOptions): string {
  const policyFile = options.policyFile ?? 'stonekeep.policy.yaml';
  const base = escapeCode(options.baseLabel);
  const command = options.command ?? 'stonekeep';
  const out: string[] = ['## Stonekeep: przegląd mapy danych', ''];
  const findings = byReviewPriority(oneQuestionPerField(result.findings));
  const blocking = findings.filter((f) => f.blocking).length;

  // Warnings come first: they say how far the rest can be trusted.
  const notes = [...(result.notes ?? [])].sort(
    (a, b) => REVIEW_NOTES.indexOf(a.code) - REVIEW_NOTES.indexOf(b.code),
  );
  if (notes.length > 0) {
    out.push(...notes.map((n) => `- **Uwaga.** ${noteText(n, escapeCode, command)}`), '');
  }

  if (findings.length === 0) {
    out.push(
      notes.length > 0
        ? `Porównanie z ${base} nie wykazało innych zmian. Najpierw sprawdź uwagi powyżej.`
        : `Względem ${base} nic się nie zmieniło w mapie danych osobowych.`,
    );
    return `${out.join('\n')}\n`;
  }

  out.push(
    `Względem ${base}: ${findings.length} ${plural(findings.length, 'pozycja', 'pozycje', 'pozycji')} do przejrzenia` +
      (blocking > 0
        ? `, w tym ${blocking} ${plural(blocking, 'blokująca', 'blokujące', 'blokujących')}.`
        : ', żadna nie blokuje.'),
    '',
  );

  const unmatched = notes.some((n) => n.code === 'base-map-elsewhere');
  const important = findings.filter((f) => reviewPriority(f) < 4);
  if (options.baseHadMap === false) {
    if (!unmatched) {
      out.push(`To pierwsze wprowadzenie mapy danych: wersja ${base} jej nie miała.`);
    }
    out.push(
      'Pola są policzone, a nie wypisane pojedynczo jako pytania.',
      '',
      '| Rodzaj zmiany | Liczba |',
      '| --- | --- |',
      ...countByRule(findings).map(([rule, n]) => `| ${REVIEW_PHRASES[rule].title} | ${n} |`),
    );
    if (important.length > 0) {
      out.push('', 'Wymaga uwagi już teraz:', '', ...table(important, important.length, command));
    }
    out.push('', ...howToAnswer(policyFile, unmatched));
    return `${out.join('\n')}\n`;
  }

  const shown = findings.slice(0, Math.max(MAX_ROWS, important.length));
  const left = findings.slice(shown.length);
  for (const one of table(shown, findings.length, command)) out.push(one);
  if (left.length > 0) {
    out.push(
      '',
      `Pokazano ${shown.length} z ${findings.length} pozycji. Pominięte: ${kinds(left)}. Pełna lista jest w raporcie SARIF i w \`${command} check --base\`.`,
    );
  }
  out.push('', ...howToAnswer(policyFile, unmatched));
  return `${out.join('\n')}\n`;
}
