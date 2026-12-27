#!/usr/bin/env node
// A dialog in Polish for the owner: checks one connector against a TEST account of its provider.
//   pnpm --filter @stonekeep/connectors build
//   node packages/connectors/scripts/sprawdz-konta.mjs [payu|przelewy24|fakturownia|baselinker] [--out <file>]
// It asks for the keys with hidden typing and gives them to the contract check (contract-check.ts)
// as a value in memory. A key is never read from an argument, a file or the environment, and never
// put there: not into process.env, not into the result, not into what is printed. What is a test
// account and what is refused is decided by the contract check alone, exactly as in
// contract-check.mjs. Without a terminal it asks nothing and checks nothing.
// Exit code, as there: 0 seen and nothing differs, 1 something differs or a test record was left,
// 2 nothing was checked. 2 is not a pass.
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const P = 'STONEKEEP_CONTRACT_';

/**
 * `intro`: at most four sentences on which test account is needed and where its key stands.
 * `ask`: what is typed; `hidden` fields are never shown. A `yesNo` field is a question: „tak” sets
 * the variable to `yes`, „nie” or nothing leaves it out, and any other word is asked again.
 */
export const SERVICES = [
  {
    id: 'payu',
    label: 'PayU',
    intro: [
      'Potrzebny jest punkt płatności (POS) w sandboksie PayU, czyli w środowisku testowym pod adresem secure.snd.payu.com.',
      'Możesz założyć własne konto w sandboksie (wystarczy adres e-mail) albo użyć publicznego punktu testowego, którego dane PayU podaje w swojej dokumentacji.',
      'We własnym koncie otwórz w panelu sandboksu: Moje sklepy, swój sklep, Punkty płatności, nazwę punktu, Klucze konfiguracji, i znajdź tam „Protokół OAuth: client_id” oraz „client_secret”.',
      'Nie wpisuj „drugiego klucza (MD5)” ani danych z prawdziwego konta PayU.',
    ],
    ask: [
      { env: 'PAYU_CLIENT_ID', label: 'client_id punktu płatności (same cyfry)' },
      { env: 'PAYU_CLIENT_SECRET', label: 'client_secret punktu płatności', hidden: true },
      {
        env: 'PAYU_CONNECTOR',
        yesNo: true,
        label:
          'Czy uruchomić w sandboksie także sam program? Zaloguje się i przeczyta listę kart wymyślonego klienta. Wpisz tak albo nie',
        told: [
          'Do tej pory zapytania wysyła sprawdzenie. Po odpowiedzi „tak” te same kroki wykona też sam Stonekeep, raz na próbę i raz naprawdę.',
          'Klient jest wymyślony i nie ma kart, więc program niczego nie usunie. Usunięcie prawdziwej karty zostaje niesprawdzone.',
        ],
      },
    ],
  },
  {
    id: 'przelewy24',
    label: 'Przelewy24',
    intro: [
      'Potrzebne jest konto w sandboksie Przelewy24, czyli w środowisku testowym pod adresem sandbox.przelewy24.pl.',
      'Według pomocy Przelewy24 najpierw trzeba się zarejestrować i zaakceptować umowę, a potem w panelu transakcyjnym, w zakładce „Moje dane”, wybrać konto w sandboksie.',
      'Dane logowania do sandboksu przychodzą osobnym e-mailem.',
      'W panelu sandboksu, w zakładce „Moje dane”, znajdź numer punktu (posId) i „klucz do raportów”, a nie klucz CRC.',
    ],
    ask: [
      { env: 'P24_POS_ID', label: 'numer punktu (posId, same cyfry)' },
      { env: 'P24_REPORT_KEY', label: 'klucz do raportów z sandboksu', hidden: true },
    ],
  },
  {
    id: 'fakturownia',
    label: 'Fakturownia',
    intro: [
      'Fakturownia nie ma środowiska testowego, więc potrzebne jest osobne, nowe konto bez żadnej faktury (nowe konto ma 30 dni okresu testowego).',
      'Przy zakładaniu konta wybierz nazwę ze słowem test po myślniku, na przykład „stonekeep-test”: bez tego sprawdzenie odmówi.',
      'Token znajdziesz w panelu: Ustawienia, Ustawienia konta, Integracja, Kod autoryzacyjny API.',
      'Sprawdzenie doda jednego wymyślonego klienta i od razu go usunie.',
    ],
    ask: [
      {
        env: 'FAKTUROWNIA_DOMAIN',
        label: 'nazwa konta, czyli część adresu przed .fakturownia.pl',
      },
      { env: 'FAKTUROWNIA_TOKEN', label: 'kod autoryzacyjny API (token)', hidden: true },
      {
        env: 'FAKTUROWNIA_INVOICES',
        yesNo: true,
        label:
          'Czy sprawdzić też faktury? Program doda dwie wymyślone faktury i je usunie. Wpisz tak albo nie',
        told: [
          'Będą to dwie faktury proforma na wymyślonych klientów. Proformy Fakturownia nie wysyła do KSeF, a program niczego nie wysyła e-mailem.',
          'Działa tylko na koncie, na którym nie ma żadnej faktury. Gdyby sprawdzenie zostało przerwane, uruchom je jeszcze raz: program rozpozna swoje rekordy i je usunie.',
        ],
      },
      {
        env: 'FAKTUROWNIA_CONNECTOR',
        yesNo: true,
        label:
          'Czy uruchomić na tym koncie także sam program? Sprawdzenie doda pięciu wymyślonych klientów i dwie faktury proforma, a na końcu wszystko usunie. Wpisz tak albo nie',
        told: [
          'Do tej pory zapytania wysyłało sprawdzenie. Po odpowiedzi „tak” Stonekeep sam wyszuka tych klientów, zrobi kopię ich danych, usunie kartę bez faktur i wyczyści dane kontaktowe na karcie z fakturą.',
          'Faktur program nie zmienia ani nie usuwa; usuwa je dopiero sprzątanie po sprawdzeniu. Niczego nie wysyła e-mailem i nie dotyka KSeF. Działa tylko na koncie, na którym nie ma żadnej faktury.',
        ],
      },
    ],
  },
  {
    id: 'baselinker',
    label: 'BaseLinker (Base.com)',
    intro: [
      'BaseLinker nie udostępnia środowisk testowych, więc potrzebne jest osobne, nowe konto (ma 14 dni bezpłatnego okresu testowego), bez prawdziwych zamówień.',
      'Token wygenerujesz w panelu: Konto i inne, Moje konto, API.',
      'Ten token otwiera całe konto, także zapis, dlatego nie używaj tokenu z konta, na którym pracuje sklep.',
      'Sprawdzenie tylko czyta: listę źródeł zamówień i wyszukanie wymyślonego adresu e-mail.',
    ],
    ask: [
      { env: 'BASELINKER_TOKEN', label: 'token API konta testowego', hidden: true },
      {
        env: 'BASELINKER_ACCOUNT',
        label: 'czy to na pewno konto testowe? Wpisz słowo test, żeby potwierdzić',
      },
      {
        env: 'BASELINKER_CONNECTOR',
        yesNo: true,
        label:
          'Czy uruchomić na tym koncie także sam program? Wyszuka zamówienia wymyślonego adresu i zrobi kopię danych. Wpisz tak albo nie',
        told: [
          'Do tej pory zapytania wysyła sprawdzenie. Po odpowiedzi „tak” to samo zrobi też sam Stonekeep.',
          'Program wysyła do BaseLinkera tylko trzy metody odczytu. Niczego nie tworzy, nie zmienia i nie usuwa.',
        ],
      },
    ],
  },
];

/** What an assumption means for the owner. Only those which the check can mark. */
const MEANS = {
  payu: {
    hosts: 'adres sandboksu PayU jest taki, jak zakłada program',
    token: 'logowanie punktu płatności (client_id i client_secret)',
    unknown_customer: 'PayU wydaje token także dla klienta, którego nie zna',
    paymethods: 'lista zapisanych kart klienta ma oczekiwany kształt i jest pusta',
    blik_tokens: 'lista tokenów BLIK jest pusta albo pominięta, gdy klient ich nie ma',
    not_found: 'próba usunięcia tokenu, którego klient nie ma, kończy się odmową',
  },
  przelewy24: {
    hosts: 'adres sandboksu Przelewy24 jest taki, jak zakłada program',
    auth: 'logowanie numerem punktu i kluczem do raportów',
    test_access: 'metoda testAccess odpowiada tak, jak opisuje dokumentacja',
  },
  fakturownia: {
    auth: 'logowanie tokenem API',
    client_search: 'wyszukanie klienta po adresie e-mail i po numerze zewnętrznym',
    address_compare: 'wyszukiwanie nie dopasowuje części adresu e-mail',
    client_calls: 'zmiana i odczyt danych klienta',
    delete_answer: 'odpowiedź na usunięcie klienta',
    missing_client: 'usunięty klient naprawdę znika (odpowiedź 404)',
    host: 'konto ma własny adres w domenie fakturownia.pl',
    client_fields:
      'pola kontaktowe karty klienta, które program czyści, istnieją i dają się zapisać',
    categories: 'lista kategorii, na której program sprawdza token, nie czytając niczyich danych',
    invoices_of_client: 'lista faktur jednego klienta zawiera tylko jego faktury, z pozycjami',
    invoice_rows: 'faktura na liście podaje numer, klienta i dane nabywcy',
    paging: 'lista faktur dzieli się na strony tak, jak zakłada program',
    no_search_by_buyer: 'faktur nie da się wyszukać po adresie e-mail nabywcy',
    validation_error: 'odrzucona zmiana kończy się odpowiedzią 422 z polem code: error',
    other_errors: 'zły token kończy się odpowiedzią 401, a brak faktury odpowiedzią 404',
    invoice_calls: 'usunięcie faktury istnieje w API (program go nie używa poza tym sprawdzeniem)',
    invoice_after_anonymise:
      'wyczyszczenie danych kontaktowych na karcie nie zmienia faktur tego klienta',
    invoice_after_client_delete:
      'faktura zachowuje dane nabywcy także wtedy, gdy ktoś usunie kartę klienta',
  },
  baselinker: {
    address: 'adres API BaseLinkera jest taki, jak zakłada program',
    token_header: 'logowanie tokenem w nagłówku X-BLToken',
    sources: 'lista źródeł zamówień',
    answer: 'kształt odpowiedzi (pole status)',
    by_email: 'wyszukanie zamówień po adresie e-mail, którego nikt nie ma',
    orders: 'lista zamówień z filtrem adresu e-mail',
  },
};

/** What the program's own connector does, operation by operation, in the owner's words. */
const DOES = {
  payu: {
    'card_token.search': 'odczyt listy zapisanych kart klienta',
    'card_token.erase': 'usunięcie zapisanej karty',
    'blik_token.search': 'odczyt listy tokenów BLIK klienta',
    'blik_token.manual': 'informacja, że tokeny BLIK usuwa się ręcznie',
    'pex_token.search': 'odczyt listy zapisanych tokenów bankowych klienta',
    'pex_token.manual': 'informacja, że tokeny bankowe usuwa człowiek',
    'other_token.search': 'wykrycie listy tokenów, której dokumentacja nie opisuje',
  },
  fakturownia: {
    'client_card.search': 'wyszukanie karty klienta',
    'client_card.export': 'kopia danych z karty klienta',
    'client_card.erase': 'usunięcie karty klienta, który nie ma faktur',
    'client_card.confirm': 'ponowny odczyt karty po usunięciu',
    'client_contact.search': 'rozpoznanie karty, na której trzeba wyczyścić dane kontaktowe',
    'client_contact.erase': 'wyczyszczenie danych kontaktowych na karcie klienta z fakturą',
    'client_contact.confirm': 'ponowny odczyt karty i porównanie faktury po zmianie',
    'other_client.search': 'policzenie innych kart z tym samym adresem e-mail',
    'invoice.search': 'policzenie faktur klienta, które zostają',
    'invoice.export': 'kopia faktury z pozycjami',
    'invoice_not_linked.manual': 'ostrzeżenie o fakturach, do których nie prowadzi żadna karta',
    'cost_invoice.manual':
      'przypomnienie o wydatkach i dokumentach magazynowych, których program nie sprawdza',
  },
  baselinker: {
    'order.search': 'wyszukanie zamówień po adresie e-mail',
    'order.export': 'kopia danych z zamówień',
    'order.manual': 'informacja, że zamówienia usuwa albo zostawia człowiek',
    'other_order.search': 'policzenie zamówień z tym adresem, które należą do kogoś innego',
    'unlisted_order.manual': 'ostrzeżenie o zamówieniach, których wyszukiwanie mogło nie zwrócić',
    'order_attachment.manual': 'ostrzeżenie o zwrotach, fakturach i paragonach do zamówień',
  },
};

/** The assumption that fails when the service does not take the key. Not always a 401: BaseLinker answers 200. */
const LOGIN = {
  payu: 'token',
  przelewy24: 'auth',
  fakturownia: 'auth',
  baselinker: 'token_header',
};

/** What stays unchecked whatever the answers were, said once per service. */
const NEVER = {
  payu: 'Usunięcie prawdziwego tokenu karty zostaje niesprawdzone: zapisanej karty nie da się utworzyć bez przeglądarki i płatności testowej.',
  przelewy24:
    'Sprawdzono tylko logowanie, bo program niczego więcej do Przelewy24 nie wysyła i niczego tam nie usuwa.',
  fakturownia: (result) =>
    result.assumptions.some((a) => a.id === 'invoices_of_client' && a.result !== 'not_checked')
      ? 'Sprawdzono na fakturach proforma. Zwykłej faktury VAT, wysyłki e-mailem i KSeF sprawdzenie nie dotyka, więc one zostają niesprawdzone.'
      : 'Faktury zostają niesprawdzone: w tym uruchomieniu sprawdzenie pracowało tylko na jednym wymyślonym kliencie.',
  baselinker:
    'Zapis i usuwanie zostają niesprawdzone: sprawdzenie tylko czyta, a program w BaseLinkerze niczego nie usuwa.',
};

/** The dialog was broken off: Ctrl+C, Ctrl+D, or the input ended. */
class Interrupted extends Error {}

/**
 * Reads lines from a terminal in raw mode, so that nothing typed is echoed unless this code writes
 * it. A hidden line is never written anywhere.
 */
function reader(input, output) {
  let pending = '';
  let ended = false;
  let wake = null;
  const onData = (chunk) => {
    pending += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    wake?.();
  };
  const onEnd = () => {
    ended = true;
    wake?.();
  };
  input.setRawMode?.(true);
  input.setEncoding?.('utf8');
  input.on('data', onData);
  input.on('end', onEnd);
  input.on('close', onEnd);
  input.resume?.();
  const line = async (label, hidden) => {
    output.write(`${label}${hidden ? ' (wpisywane znaki nie będą widoczne)' : ''}: `);
    let text = '';
    for (;;) {
      while (pending === '') {
        if (ended) throw new Interrupted();
        await new Promise((r) => (wake = r));
        wake = null;
      }
      const c = pending[0];
      pending = pending.slice(1);
      if (c === '\u0003' || c === '\u0004') throw new Interrupted();
      if (c === '\r' || c === '\n') {
        // A pasted line may end with both.
        if (c === '\r' && pending[0] === '\n') pending = pending.slice(1);
        output.write('\n');
        return text.trim();
      }
      if (c === '\u007f' || c === '\b') {
        if (text !== '' && !hidden) output.write('\b \b');
        text = text.slice(0, -1);
        continue;
      }
      // Arrow keys and the like: an escape and the rest of its sequence.
      if (c === '\u001b') {
        const rest = /^(\[[0-9;?]*[ -/]*[@-~]|O.|.)?/.exec(pending);
        pending = pending.slice(rest?.[0].length ?? 0);
        continue;
      }
      if (c < ' ') continue;
      text += c;
      if (!hidden) output.write(c);
    }
  };
  const close = () => {
    input.off('data', onData);
    input.off('end', onEnd);
    input.off('close', onEnd);
    input.setRawMode?.(false);
    input.pause?.();
  };
  return { line, close };
}

/** The result in plain Polish. Ids, fixed sentences and status numbers only. */
export function wynikPl(service, result) {
  const means = MEANS[service.id] ?? {};
  const name = (a) => `${means[a.id] ?? a.id}${a.note ? ` (${a.note})` : ''}`;
  const of = (kind) => result.assumptions.filter((a) => a.result === kind);
  const seen = of('seen');
  const differs = of('differs');
  const rest = of('not_checked');
  const lines = [''];
  const beside = () => {
    const out = [];
    if ((result.remarksPl ?? []).length > 0)
      out.push('', 'Uwagi:', ...result.remarksPl.map((r) => `  * ${r}.`));
    if ((result.leftPl ?? []).length > 0)
      out.push(
        '',
        'UWAGA: w usłudze mogło zostać to, co niżej. Uruchom sprawdzenie jeszcze raz, a jeśli to nie pomoże, usuń ręcznie w panelu:',
        ...result.leftPl.map((r) => `  ! ${r}`),
      );
    else if (result.cleanedUp === false)
      out.push(
        '',
        'UWAGA: rekord testowy mógł zostać w usłudze. Poszukaj w panelu nazwy „stonekeep-contract” albo „Contract Check” i usuń go ręcznie.',
      );
    return out;
  };
  if (result.host === null) {
    lines.push(
      `${service.label}: NICZEGO NIE SPRAWDZONO. To nie jest wynik pozytywny.`,
      `Powód: ${result.reasonPl ?? 'nieznany'}.`,
      ...beside(),
    );
    return lines.join('\n');
  }
  lines.push(
    result.checked
      ? `${service.label}: sprawdzono na ${result.host} (${result.date}).`
      : `${service.label}: wywołano ${result.host} (${result.date}), ale NICZEGO NIE POTWIERDZONO. To nie jest wynik pozytywny.`,
  );
  if (differs.some((a) => a.id === LOGIN[service.id]))
    lines.push(
      'Usługa odrzuciła klucz. Sprawdź, czy pochodzi z konta testowego, czy to właściwe pole w panelu i czy został skopiowany w całości. Potem uruchom polecenie jeszcze raz.',
    );
  lines.push('', `Potwierdzono (${seen.length}):`);
  lines.push(...(seen.length > 0 ? seen.map((a) => `  + ${name(a)}`) : ['  nic']));
  lines.push('', `Inaczej, niż zakłada program (${differs.length}):`);
  lines.push(...(differs.length > 0 ? differs.map((a) => `  ! ${name(a)}`) : ['  nic']));
  lines.push(
    '',
    `Niesprawdzone (${rest.length}): tych założeń to sprawdzenie nie dotknęło, więc nadal opierają się tylko na dokumentacji.`,
  );
  const never = NEVER[service.id];
  if (never) lines.push(`  ${typeof never === 'function' ? never(result) : never}`);
  if (Array.isArray(result.connector)) {
    const does = DOES[service.id] ?? {};
    const what = (o) => {
      const key = `${o.resource}.${o.operation}`;
      return `${does[key] ?? key}${o.note ? ` (${o.note})` : ''}`;
    };
    const did = (kind, on) =>
      result.connector.filter((o) => o.result === kind && (on === undefined || o.on === on));
    const onRecord = did('seen', 'record');
    const onNothing = did('seen', 'nothing');
    const wrong = did('differs');
    const idle = did('not_checked');
    lines.push('', 'Sam program na tym koncie (zapytania wysyłał Stonekeep, a nie sprawdzenie):');
    lines.push(`  Zrobił na wymyślonych wpisach to, co powinien (${onRecord.length}):`);
    lines.push(...(onRecord.length > 0 ? onRecord.map((o) => `    + ${what(o)}`) : ['    nic']));
    if (onNothing.length > 0)
      lines.push(
        `  Uruchomił i niczego nie znalazł, bo nie było czego szukać (${onNothing.length}). To nie dowodzi, że znajdzie prawdziwy wpis:`,
        ...onNothing.map((o) => `    + ${what(o)}`),
      );
    lines.push(`  Zrobił coś innego, niż powinien (${wrong.length}):`);
    lines.push(...(wrong.length > 0 ? wrong.map((o) => `    ! ${what(o)}`) : ['    nic']));
    if (idle.length > 0)
      lines.push(`  Nie uruchomił (${idle.length}):`, ...idle.map((o) => `    - ${what(o)}`));
  }
  lines.push(...beside());
  return lines.join('\n');
}

/**
 * The whole dialog. `io`: `input`, `output`, `args`, and `save(file, text)`. `lib`: the built
 * contract check (`runContractCheck`, `contractExitCode`). Returns the exit code.
 */
export async function rozmowa(io, lib) {
  const say = (m) => io.output.write(`${m}\n`);
  const args = [...io.args];
  const at = args.indexOf('--out');
  const out = at >= 0 ? args.splice(at, 2)[1] : undefined;
  const named = args.shift();
  // Whatever else stands there is not repeated: somebody may have put a key into the command.
  if (args.length > 0 || (at >= 0 && !out) || (named !== undefined && !/^[a-z0-9]+$/.test(named))) {
    say(
      'Nie rozumiem tego polecenia. Kluczy nie podaje się w poleceniu: program sam o nie zapyta.',
    );
    say('Użycie: sprawdz-konta.mjs [payu|przelewy24|fakturownia|baselinker] [--out <plik>]');
    return 2;
  }
  if (io.input.isTTY !== true || io.output.isTTY !== true) {
    say(
      'To polecenie działa tylko w oknie terminala, w którym możesz pisać: pyta o klucz i ukrywa go podczas wpisywania.',
    );
    say(
      'Nie przyjmuje kluczy z pliku, z potoku ani z polecenia, żeby nigdzie nie zostały zapisane. Niczego nie wywołano i niczego nie sprawdzono.',
    );
    say('Otwórz terminal (na przykład PowerShell) i uruchom je tam jeszcze raz.');
    return 2;
  }

  const secrets = [];
  const env = {};
  const read = reader(io.input, io.output);
  let service;
  try {
    say('Sprawdzenie integracji na koncie TESTOWYM.');
    say(
      'Klucz zostaje tylko w pamięci tego programu do końca sprawdzenia. Nie trafia do pliku ani na ekran.',
    );
    say('W każdej chwili możesz przerwać klawiszami Ctrl+C.');
    if (named !== undefined) service = SERVICES.find((s) => s.id === named);
    if (named !== undefined && service === undefined) {
      say('Nie znam tej usługi. Wybierz ją z listy.');
    }
    while (service === undefined) {
      say('');
      SERVICES.forEach((s, i) => say(`  ${i + 1}. ${s.label}`));
      const answer = (await read.line('Którą usługę sprawdzić? Wpisz numer', false)).toLowerCase();
      service = SERVICES.find((s, i) => String(i + 1) === answer || s.id === answer);
      if (service === undefined) say('Wpisz numer od 1 do 4.');
    }
    say('');
    say(`${service.label}. Czego potrzebujesz:`);
    for (const sentence of service.intro) say(`  ${sentence}`);
    say('');
    for (const field of service.ask) {
      if (field.yesNo === true) {
        say('');
        for (const sentence of field.told ?? []) say(`  ${sentence}`);
        for (;;) {
          const answer = (await read.line(field.label, false)).toLowerCase();
          if (answer === 'tak' || answer === 't' || answer === 'yes')
            env[`${P}${field.env}`] = 'yes';
          else if (answer !== 'nie' && answer !== 'n' && answer !== 'no' && answer !== '') {
            say('Wpisz tak albo nie.');
            continue;
          }
          break;
        }
        continue;
      }
      const value = await read.line(`Podaj: ${field.label}`, field.hidden === true);
      if (field.hidden === true && value !== '') secrets.push(value);
      env[`${P}${field.env}`] = value;
    }
  } catch (error) {
    if (!(error instanceof Interrupted)) throw error;
    say('');
    say('Przerwano. Niczego nie wywołano i niczego nie zapisano.');
    return 2;
  } finally {
    read.close();
  }

  say('');
  say('Sprawdzam. To potrwa kilka sekund, nie zamykaj okna.');
  let result;
  try {
    // The keys go as a value. The environment of this process, and of any other, never has them.
    result = await lib.runContractCheck(service.id, env);
  } catch {
    // The text of an unknown error may hold what the provider said, or a key.
    say('Sprawdzenie przerwał nieoczekiwany błąd. Wyniku nie zapisano.');
    return 2;
  }
  const text = wynikPl(service, result);
  const json = `${JSON.stringify(result, null, 2)}\n`;
  // Nothing of the result is built from a key. Should that ever change, it does not leave.
  if (secrets.some((s) => s.length >= 4 && (text.includes(s) || json.includes(s)))) {
    say('Wynik zawierał wpisany klucz, więc nie został pokazany ani zapisany. Zgłoś to autorom.');
    return 1;
  }
  say(text);
  const file = resolve(out ?? `stonekeep-contract-${service.id}.json`);
  try {
    io.save(file, json);
    say('');
    say(`Wynik zapisano w pliku ${file}. Nie ma w nim klucza ani treści odpowiedzi usługi.`);
  } catch {
    say('');
    say(`Nie udało się zapisać pliku ${file}. Wynik powyżej jest pełny.`);
  }
  say(
    'Gdy skończysz testy, unieważnij klucz i zamknij konto testowe w panelu usługi: program tego nie robi. Kroki są w packages/docs/konta-testowe.md.',
  );
  return lib.contractExitCode(result);
}

/** Whether this file is the command that was started. Windows spells one path in several ways. */
function startedAsCommand() {
  if (process.argv[1] === undefined) return false;
  try {
    const same = (p) => realpathSync(p).toLowerCase();
    return same(process.argv[1]) === same(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (startedAsCommand()) {
  const io = {
    input: process.stdin,
    output: process.stdout,
    args: process.argv.slice(2),
    save: (file, text) => writeFileSync(file, text),
  };
  const dist = resolve(dirname(fileURLToPath(import.meta.url)), '../dist/contract-check.js');
  let lib = { runContractCheck: undefined, contractExitCode: undefined };
  // Without a terminal the refusal needs no build.
  if (process.stdin.isTTY === true && process.stdout.isTTY === true) {
    if (!existsSync(dist)) {
      process.stderr.write(`Brak ${dist}. Najpierw: pnpm --filter @stonekeep/connectors build\n`);
      process.exit(2);
    }
    lib = await import(pathToFileURL(dist).href);
  }
  process.exitCode = await rozmowa(io, lib);
}
