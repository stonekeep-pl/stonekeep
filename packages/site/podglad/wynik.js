/** The result of an analysis as a file to pass on and as a text for a developer. No script, no links. */
import { esc } from '../../connectors/src/report/escape.ts';
import { because, what, why } from '../../cli/src/scan-text-pl.ts';
import { TYLKO_PROGRAM } from './zamiast/czytniki.js';
import { ODMOWY, WRAZLIWE, kategoria, poPolsku } from './zdania.js';

const miejsce = (f) => `${f.location.file}:${f.location.line}`;
const pol = (n) =>
  n === 1
    ? 'pole'
    : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14)
      ? 'pola'
      : 'pól';

/** What needs a person: new fields when there was a map to compare with, and sensitive ones always. */
export function doDecyzji(a) {
  const nowe = new Set((a.changes?.added ?? []).map((f) => f.id));
  return a.fields
    .filter((f) => nowe.has(f.id) || WRAZLIWE.has(f.category))
    .map((f) => ({ ...f, nowe: nowe.has(f.id) }))
    .sort(
      (x, y) =>
        Number(y.nowe) - Number(x.nowe) ||
        Number(WRAZLIWE.has(y.category)) - Number(WRAZLIWE.has(x.category)),
    );
}

/** Why the program thinks so, in the sentences of `stonekeep scan`. */
export const powodPola = (a, f) => (a.reasons[f.id] ? because(a.reasons[f.id]) : '');
/** Why nobody but a person can say what is in the field. */
export const pytanie = (f) => why[f.why] + (f.category ? ` (może: ${kategoria(f.category)})` : '');
/**
 * Schemas the page does not carry a reader for: migrations and entities in PHP, mappings of Doctrine in
 * XML, schemas of Drizzle. The program reads them, so they are neither "not supported" nor "nothing found".
 */
export const tylkoProgram = (a) => [
  ...new Set(a.notChecked.filter((n) => n.what === TYLKO_PROGRAM).map((n) => n.file)),
];
const nieodczytane = (a) => {
  const t = tylkoProgram(a);
  return [
    ...(t.length === 1
      ? [`${t[0]}: tego pliku ta strona nie czyta, czyta go program: stonekeep scan`]
      : t.length > 1
        ? [
            `Tych plików ta strona nie czyta, czyta je program: stonekeep scan (${t.length}): ${t.join(', ')}`,
          ]
        : []),
    ...a.notChecked
      .filter((n) => n.what !== TYLKO_PROGRAM)
      .map((n) => `${n.file}${n.line ? `, wiersz ${n.line}` : ''}: ${what(n)}`),
  ];
};
/** No result may be read as "all clear": what nobody could judge stands beside what was found. */
export const ileNiewiadomych = (a) =>
  [
    a.toCheck.length > 0 && `nierozpoznane: ${a.toCheck.length}`,
    a.notChecked.length > 0 && `nieodczytane miejsca: ${a.notChecked.length}`,
  ]
    .filter(Boolean)
    .join(', ');

const pominiete = (a, as, zdanie) => {
  const t = a.passedOver.filter((p) => p.as === as);
  const nazwy = new Set(t.flatMap((p) => (as === 'order' ? p.columns : as === 'record' ? `${p.table} (${p.columns.join(', ')})` : p.table)));
  return nazwy.size > 0 ? [`${zdanie}: ${[...nazwy].join(', ')}`] : [];
};

export function niesprawdzone(a, odmowy) {
  return [
    ...nieodczytane(a),
    ...a.incomplete.filter((m) => !m.startsWith('No schema was read')).map(poPolsku),
    ...(a.notAssessed.length > 0
      ? [
          `Tabele nieocenione: ${a.notAssessed.length} (${a.notAssessed.map((t) => t.table).join(', ')}). Nic w nich nie wskazuje na ludzi, ale nikt tego nie potwierdził`,
        ]
      : []),
    ...pominiete(a, 'things', 'Pominięte jako listy rzeczy'),
    ...pominiete(a, 'keys', 'Tabele z samymi kluczami i datami zapisu'),
    ...pominiete(a, 'order', 'Kolumny uznane za porządkowe'),
    ...pominiete(a, 'record', 'Dane wpisu o osobie, bez osobnych pytań'),
    ...odmowy.map((o) => `Nie otwarto: ${o.ile}. Powód: ${ODMOWY[o.powod]}`),
    'Wartości w bazie: ta kontrola czyta tylko nazwy pól',
    'Kod programu, dzienniki zdarzeń, poczta, arkusze i usługi z zewnątrz',
  ];
}

const STYL =
  'body{font:16px/1.55 "Segoe UI",system-ui,Arial,sans-serif;color:#1d1c19;background:#fff;margin:0 auto;padding:2rem 1.25rem;max-width:52rem;overflow-wrap:anywhere}h1,h2{font-weight:600;line-height:1.15}h2{margin:2.2rem 0 .6rem;border-top:2px solid;padding-top:.6rem}table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:.4rem .6rem .4rem 0;border-bottom:1px solid #c9c4b6}code{font-family:Consolas,monospace;font-size:.92em}.m{color:#4b4e46}@media print{body{background:#fff;padding:0}}';

const tabela = (naglowki, wiersze) =>
  `<table><thead><tr>${naglowki.map((n) => `<th scope="col">${n}</th>`).join('')}</tr></thead><tbody>${wiersze
    .map((w) => `<tr>${w.map((k) => `<td>${k}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;

export function plikDoPrzekazania(a, odmowy, dzien) {
  const decyzje = doDecyzji(a);
  const z = a.changes;
  const zmiany = !z
    ? '<p>Nie było zapisanej mapy do porównania, więc nie wiadomo, co jest nowe.</p>'
    : z.added.length + z.gone.length + z.recategorised.length === 0
      ? '<p>Lista pól jest taka sama jak w zapisanej mapie.</p>'
      : `<ul>${[
          ...z.added.map(
            (f) => `Nowe pole: <code>${esc(f.id)}</code>, ${esc(kategoria(f.category))}`,
          ),
          ...z.gone.map((f) => `Pola już nie ma: <code>${esc(f.id)}</code>`),
          ...z.recategorised.map(
            (c) =>
              `Inny rodzaj: <code>${esc(c.id)}</code>, było: ${esc(kategoria(c.before))}, jest: ${esc(kategoria(c.after))}`,
          ),
        ]
          .map((x) => `<li>${x}</li>`)
          .join('')}</ul>`;
  return `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Dane osobowe w schemacie, ${esc(dzien)}</title><style>${STYL}</style></head><body>
<h1>Dane osobowe w schemacie projektu</h1>
<p class="m">Przygotowano ${esc(dzien)} w przeglądarce, z plików wskazanych przez autora. Odczytano plików: ${a.filesScanned}, pól w schematach: ${a.schemaFieldCount}. Nazwy pól ocenia program, dlatego wynik przegląda człowiek. To nie jest ocena zgodności z RODO.</p>
<p><b>Z danymi osobowymi: ${a.fields.length}, nierozpoznane: ${a.toCheck.length}, nieodczytane miejsca: ${a.notChecked.length + a.incomplete.length}.</b></p>
<h2>Co się zmieniło</h2>${zmiany}
<h2>Co wymaga decyzji: ${decyzje.length}</h2>${
    decyzje.length === 0
      ? '<p>Program nie wskazał pól, o które trzeba zapytać. To nie znaczy, że nie ma ich wcale.</p>'
      : tabela(
          ['Pole', 'Co to jest', 'Gdzie', 'Po co je zbieracie? Kto odpowiada?'],
          decyzje.map((f) => [
            `<code>${esc(f.id)}</code>${f.nowe ? ' (nowe)' : ''}`,
            esc(kategoria(f.category)),
            `<code>${esc(miejsce(f))}</code>`,
            '',
          ]),
        )
  }
<h2>Wszystkie znalezione pola: ${a.fields.length}</h2>${
    a.fields.length === 0
      ? '<p>Żadna nazwa pola nie wygląda na dane osobowe.</p>'
      : tabela(
          ['Pole', 'Co to jest i skąd to wiadomo', 'Gdzie'],
          a.fields.map((f) => [
            `<code>${esc(f.id)}</code>`,
            `${esc(kategoria(f.category))}<br><span class="m">${esc(powodPola(a, f))}</span>`,
            `<code>${esc(miejsce(f))}</code>`,
          ]),
        )
  }
${
  a.toCheck.length > 0
    ? `<h2>Do sprawdzenia przez człowieka: ${a.toCheck.length}</h2><p>Nazwa tych pól nie rozstrzyga, co w nich jest. Nie liczą się jako znalezione i niczego nie blokują.</p>${tabela(
        ['Pole', 'Dlaczego pytamy', 'Gdzie', 'Co tam trafia?'],
        a.toCheck.map((f) => [
          `<code>${esc(f.id)}</code>`,
          esc(pytanie(f)),
          `<code>${esc(miejsce(f))}</code>`,
          '',
        ]),
      )}`
    : ''
}
<h2>Czego nie sprawdzono</h2><ul>${niesprawdzone(a, odmowy)
    .map((x) => `<li>${esc(x)}</li>`)
    .join('')}${
    a.others.length > 0
      ? `<li>Pozostałe pola, o które program nie pyta (${a.others.length}): ${a.others
          .slice(0, 300)
          .map((x) => `<code>${esc(x)}</code>`)
          .join(', ')}${a.others.length > 300 ? ' i dalsze' : ''}</li>`
      : ''
  }</ul>
</body></html>
`;
}

export function tekstDlaProgramisty(a, odmowy, dzien) {
  const decyzje = doDecyzji(a);
  const uwagi = [
    ...[...a.incomplete.filter((m) => !m.startsWith('No schema was read')), ...a.warnings].map(
      poPolsku,
    ),
    ...nieodczytane(a),
  ];
  const reszta = a.toCheck.length - 40;
  return [
    `Cześć, przesyłam wynik sprawdzenia schematu naszego projektu z ${dzien} (plików: ${a.filesScanned}, ${a.schemaFieldCount} ${pol(a.schemaFieldCount)}).`,
    '',
    decyzje.length > 0
      ? 'Proszę, napisz przy każdym polu, po co je zbieramy, kto za nie odpowiada i czy możemy z niego zrezygnować:'
      : 'Program nie wskazał pól, o które muszę zapytać. Potwierdź, proszę, że to właściwe pliki.',
    ...decyzje.map(
      (f) => `- ${f.id} (${kategoria(f.category)}), ${miejsce(f)}${f.nowe ? ', nowe' : ''}`,
    ),
    ...(a.toCheck.length > 0
      ? [
          '',
          'Tych pól program nie rozpoznał. Napisz, proszę, co tam trafia:',
          ...a.toCheck.slice(0, 40).map((f) => `- ${f.id}, ${miejsce(f)}: ${pytanie(f)}`),
          ...(reszta > 0 ? [`- i jeszcze ${reszta}, wszystkie pokaże polecenie niżej`] : []),
        ]
      : []),
    ...(uwagi.length > 0
      ? ['', 'Tych miejsc nie udało się w pełni odczytać:', ...uwagi.map((u) => `- ${u}`)]
      : []),
    ...(odmowy.length > 0
      ? [
          '',
          'Tych plików strona nie otwierała:',
          ...odmowy.map((o) => `- ${o.ile}: ${ODMOWY[o.powod]}`),
        ]
      : []),
    '',
    'To samo sprawdzisz u siebie w głównym folderze projektu, bez zapisywania czegokolwiek:',
    'npx @stonekeep/cli scan --dry-run',
    '(w PowerShell: npx.cmd @stonekeep/cli scan --dry-run)',
  ].join('\n');
}
