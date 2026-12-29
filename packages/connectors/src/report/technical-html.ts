/**
 * The technical appendix as one self-contained HTML document: inline CSS, no script, no external
 * resource. Every value is escaped. It is made for engineers and is printable.
 */
import { esc } from './escape.js';
import type { TechnicalAppendix } from './types.js';

export const escapeHtml = esc;
const e = escapeHtml;
const NONE = 'brak danych';

const LIMITS = [
  'Zgodność sum kontrolnych dowodzi tylko, że pliki raportu nie zmieniły się od chwili ich zapisania. Nie dowodzi, kto je zapisał ani że opisują prawdziwy stan systemów.',
  'Suma zapisana w tym samym folderze co raport nie wykryje podmiany całego folderu razem z manifestem. Wykrywa ją dopiero suma manifestu przekazana odrębnym kanałem i podana w opcji --manifest-sha256.',
  'Atrapa API (mock) nie dowodzi zachowania prawdziwego dostawcy: ani formatu odpowiedzi, ani limitów, ani tego, że dane faktycznie zniknęły. Dotyczy to tylko łączników opisanych w tabeli jako atrapa; przy pozostałych tabela podaje dokładnie to, co zadeklarowano, albo że nie zadeklarowano nic.',
  'Raport nie zawiera wartości danych osobowych, tylko identyfikatory i liczby. „Nie policzono” oznacza, że liczby nie ustalono, a nie że wynosi zero.',
  'Odpowiedzialna osoba podejmuje decyzję prawną. To narzędzie nie jest poradą prawną.',
];

function table(caption: string, headers: string[], rows: string[][], empty: string): string {
  const head = headers.map((h) => `<th scope="col">${e(h)}</th>`).join('');
  const body =
    rows.length === 0
      ? `<tr><td colspan="${headers.length}">${e(empty)}</td></tr>`
      : rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<table><caption>${e(caption)}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

const code = (v: string): string => `<code>${e(v)}</code>`;
const orNone = (v: string | null): string => (v === null ? e(NONE) : code(v));

export function renderTechnicalAppendixHtml(a: TechnicalAppendix): string {
  const mark = a.simulation
    ? '<p class="sim" role="note"><strong>SYMULACJA.</strong> Dokument powstał z próbnego uruchomienia lub demonstracji i nie potwierdza usunięcia żadnych danych.</p>'
    : '';
  const fact = (name: string, value: string): string => `<dt>${e(name)}</dt><dd>${value}</dd>`;
  const facts = [
    fact('Projekt', e(a.project)),
    fact('Numer sprawy', e(a.caseNumber)),
    fact('Identyfikator przebiegu', orNone(a.runId)),
    fact('Narzędzie', code(`${a.tool.name} ${a.tool.version}`)),
    fact('Commit', orNone(a.commit)),
    fact(
      'Mapa danych',
      a.dataMap === null
        ? e(NONE)
        : `wersja ${e(String(a.dataMap.version))}, SHA-256 ${code(a.dataMap.sha256)}`,
    ),
    fact(
      'Polityka',
      a.policy === null
        ? e(NONE)
        : `wersja ${e(String(a.policy.version))}, SHA-256 ${code(a.policy.sha256)}`,
    ),
    ...(a.interim
      ? [
          fact(
            'Odpowiedź tymczasowa',
            `${e(a.interim.sentOn)}, obiecany termin ${e(a.interim.promised)}, podstawa uwagi w raporcie: ${code(a.interim.sourceUrl)}`,
          ),
        ]
      : []),
  ].join('');

  const failed = a.connectors.some((c) => c.error !== undefined);
  // MySQL and MariaDB: the connector keeps the id `postgres`, the server is named beside it.
  const servers = a.connectors.some((c) => c.server !== undefined);
  const connectors = table(
    'Łączniki i to, z czym je sprawdzono',
    [
      'Nazwa',
      'Typ',
      ...(servers ? ['Serwer'] : []),
      'Sprawdzono z',
      'Co to oznacza',
      ...(failed ? ['Błąd'] : []),
    ],
    a.connectors.map((c) => [
      code(c.name),
      code(c.type),
      ...(servers
        ? [
            e(
              c.server === 'mysql'
                ? 'MySQL'
                : c.server === 'mariadb'
                  ? 'MariaDB'
                  : c.server === 'sqlite'
                    ? 'SQLite'
                    : '—',
            ),
          ]
        : []),
      e(c.checkedAgainst),
      e(meaning(c.checkedAgainst)),
      ...(failed ? [e(c.error ?? 'brak')] : []),
    ]),
    'Brak łączników.',
  );
  const resources = table(
    'Zasoby: stan, powód, liczba',
    ['Łącznik', 'Zasób', 'Stan', 'Powód', 'Liczba'],
    a.resources.map((r) => [
      code(r.connector),
      code(r.resource),
      e(r.state),
      e(r.reason),
      r.count === null ? 'nie policzono' : e(String(r.count)),
    ]),
    'Brak zasobów.',
  );
  const findings = table(
    'Ustalenia przeglądu mapy danych',
    ['Reguła', 'Pole', 'Blokuje'],
    a.reviewFindings.map((f) => [code(f.rule), code(f.fieldId), f.blocking ? 'tak' : 'nie']),
    a.changesCompared
      ? 'Porównano z poprzednią wersją: przegląd niczego nie zgłosił.'
      : 'Nie porównano z poprzednią wersją, więc nie wiadomo, czy coś się zmieniło.',
  );
  const steps =
    a.howToVerify.length === 0
      ? '<p>Brak kroków.</p>'
      : `<ol>${a.howToVerify.map((s) => `<li><code>${e(s)}</code></li>`).join('')}</ol>`;

  return `<!DOCTYPE html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(`Załącznik techniczny: ${a.project}, sprawa ${a.caseNumber}`)}</title>
<style>
${a.simulation ? '@page{@top-right{content:"SYMULACJA, nie dokument wykonania";font:700 8pt sans-serif;border-bottom:3px double #000}}' : ''}
body{font:14px/1.5 system-ui,Segoe UI,Arial,sans-serif;color:#111;background:#fff;max-width:960px;margin:0 auto;padding:24px}
h1{font-size:22px}h2{font-size:17px;margin-top:28px;border-bottom:1px solid #444}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 16px}dt{font-weight:600}dd{margin:0;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%;margin:8px 0}caption{text-align:left;font-weight:600;padding:4px 0}
th,td{border:1px solid #444;padding:4px 8px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eee}
code{font-family:Consolas,monospace;font-size:13px}
.sim{border:3px double #000;padding:8px 12px;font-size:15px}
@media print{body{max-width:none;padding:0}h2,table{break-inside:avoid}.sim{border:3px double #000}}
</style>
</head>
<body>
<header>
<h1>Załącznik techniczny do raportu zmian i realizacji wniosku</h1>
${mark}
</header>
<main>
<section aria-labelledby="h-dane"><h2 id="h-dane">Dane identyfikujące</h2><dl>${facts}</dl></section>
<section aria-labelledby="h-lacz"><h2 id="h-lacz">Łączniki</h2>
<p>Kolumna „Sprawdzono z” podaje deklarację łącznika bez zmian. Kolumna „Co to oznacza” mówi, co z niej wynika.</p>${connectors}</section>
<section aria-labelledby="h-zas"><h2 id="h-zas">Zasoby</h2>${resources}</section>
<section aria-labelledby="h-prz"><h2 id="h-prz">Przegląd mapy danych</h2>${findings}</section>
<section aria-labelledby="h-wer"><h2 id="h-wer">Jak sprawdzić integralność</h2>
<p>Uruchom <code>stonekeep report verify &lt;folder&gt;</code>. Sama ta komenda sprawdza spójność folderu z jego własnym manifestem. Żeby wykryć podmianę folderu razem z manifestem, podaj sumę manifestu otrzymaną osobno: <code>stonekeep report verify &lt;folder&gt; --manifest-sha256 &lt;suma przekazana osobno&gt;</code>.</p>${steps}</section>
<section aria-labelledby="h-lim"><h2 id="h-lim">Ograniczenia</h2><ul>${LIMITS.map((l) => `<li>${e(l)}</li>`).join('')}</ul></section>
</main>
</body>
</html>
`;
}

/** Said per connector: a mock, no declaration, or a text the report cannot judge. */
function meaning(checkedAgainst: string): string {
  if (/brak deklaracji/i.test(checkedAgainst)) return 'Nie zadeklarowano, z czym sprawdzono.';
  if (/atrap|mock|fake/i.test(checkedAgainst)) {
    return 'Tylko atrapa API: nie dowodzi zachowania prawdziwego dostawcy.';
  }
  return 'Deklaracja łącznika, niezweryfikowana przez raport.';
}
