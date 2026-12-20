/**
 * RODO document pack for small Polish teams: templates ("wzory") prefilled from the
 * record of processing and the data map. Every file is a starting point to adapt,
 * marked with [UZUPEŁNIJ: …] where Stonekeep cannot know the answer.
 *
 * The texts quote GDPR articles so readers can check the source. They are not legal
 * advice and do not replace a lawyer or a data protection officer.
 */
import { LEGAL_SOURCES, RODO_FACTS } from './legal.js';
import { printable, printableText } from './review-types.js';
import type { LegalBasis, RopaActivityConfig, RopaConfig } from './ropa.js';
import { SPECIAL_CATEGORIES, TRANSFER_UNKNOWN, UNKNOWN_BASIS } from './ropa.js';
import { dataCategoryLabel, legalBasisLabel, specialConditionLabel } from './ropa-render.js';
import { compareStrings } from './text.js';
import type { DataMap } from './types.js';

export interface DocumentFile {
  /** Path relative to the output folder, POSIX separators. */
  path: string;
  title: string;
  /** Plain-language "when do I use this". */
  when: string;
  content: string;
}

export interface DocumentPackInput {
  ropa?: RopaConfig | undefined;
  datamap: DataMap;
  /** ISO date printed on every document. */
  asOf: string;
  /** Who handles incidents (name, phone), from the company profile. */
  incidentContact?: string | undefined;
  /** The company stated it has not appointed a DPO. */
  noDpo?: boolean | undefined;
}

type DraftFile = Omit<DocumentFile, 'when'>;

const FILL = (what: string) => `[UZUPEŁNIJ: ${what}]`;

const HEADER = (title: string, asOf: string) =>
  `# ${title}\n\n> Wzór przygotowany przez Stonekeep (${asOf}) na podstawie rejestru czynności przetwarzania i mapy danych. Dostosuj go do swojej sytuacji. Nie stanowi porady prawnej.\n`;

const isTodo = (s: string | undefined) => s === undefined || s.trim().startsWith('TODO');
const val = (s: string | undefined, what: string) => (isTodo(s) ? FILL(what) : (s as string));

function controllerBlock(ropa: RopaConfig | undefined, noDpo = false): string {
  const c = ropa?.controller;
  const lines = [
    `**Administrator danych:** ${val(c?.name, 'pełna nazwa firmy lub imię i nazwisko przedsiębiorcy')}`,
    `**Adres:** ${val(c?.address, 'adres siedziby')}`,
    `**Kontakt w sprawach danych osobowych:** ${val(c?.contact, 'e-mail lub telefon')}`,
  ];
  if (ropa?.dpo && !isTodo(ropa.dpo.name)) {
    lines.push(
      `**Inspektor ochrony danych:** ${ropa.dpo.name}, ${val(ropa.dpo.contact, 'kontakt do IOD')}`,
    );
  } else if (noDpo) {
    lines.push(
      '**Inspektor ochrony danych:** administrator nie wyznaczył inspektora ochrony danych; w sprawach danych osobowych pisz na adres podany wyżej.',
    );
  } else {
    lines.push(
      `**Inspektor ochrony danych:** ${FILL('dane IOD albo zdanie: „Administrator nie wyznaczył inspektora ochrony danych.”')}`,
    );
  }
  return lines.map((l) => `- ${l}`).join('\n');
}

function activities(ropa: RopaConfig | undefined): RopaActivityConfig[] {
  return ropa?.activities ?? [];
}

/** Health or other special-category data given on explicit consent (Art. 9(2)(a) GDPR). */
function hasExplicitConsent(a: RopaActivityConfig): boolean {
  return a.specialCategoryConditions.includes('explicit_consent');
}

function rightsFor(bases: readonly LegalBasis[], explicitConsent = false): string[] {
  const rights = [
    'dostępu do swoich danych i otrzymania ich kopii (art. 15 RODO),',
    'sprostowania danych (art. 16 RODO),',
    'usunięcia danych (art. 17 RODO),',
    'ograniczenia przetwarzania (art. 18 RODO),',
  ];
  if (bases.includes('consent') || bases.includes('contract') || explicitConsent) {
    rights.push('przenoszenia danych (art. 20 RODO),');
  }
  if (bases.includes('legitimate_interests') || bases.includes('public_task')) {
    rights.push(
      'wniesienia sprzeciwu wobec przetwarzania z przyczyn związanych z Twoją szczególną sytuacją (art. 21 RODO),',
    );
  }
  if (explicitConsent) {
    // Art. 13(2)(c) GDPR names Art. 9(2)(a) next to Art. 6(1)(a); Art. 20(1)(a) names both as well.
    rights.push(
      'cofnięcia w dowolnym momencie zgody na przetwarzanie danych szczególnych kategorii, np. o zdrowiu, bez wpływu na zgodność z prawem przetwarzania przed jej cofnięciem (art. 7 ust. 3 RODO),',
    );
  } else if (bases.includes('consent')) {
    rights.push(
      'cofnięcia zgody w dowolnym momencie, bez wpływu na zgodność z prawem przetwarzania przed jej cofnięciem (art. 7 ust. 3 RODO),',
    );
  }
  rights.push(`wniesienia skargi do organu nadzorczego: ${RODO_FACTS.uodoAddress} (art. 77 RODO).`);
  return rights;
}

/** The bases that decide whether giving data is obligatory; the others say nothing about it. */
const REQUIREMENT_BASES: readonly LegalBasis[] = ['contract', 'legal_obligation', 'consent'];

/** Purposes that describe direct marketing: the objection of Art. 21(2) to (4) GDPR has to be told then. */
// "reklam(?!acj)": a complaint ("reklamacja") is not an advertisement; "handlow" only after "informacj" or
// "ofert" because a "spółka handlowa" is not a mailing. Words never give the whole answer, see `marketingQuestion`.
const MARKETING =
  /marketing|newsletter|mailing|\bsms\b|reklam(?!acj)|promoc|(informacj|ofert)\w* handlow|(wysy[łl]|przesy[łl]|prezent)\w* (\w+ )?ofert|rabat|lojalno|loyalty|discount|porzucon\w* koszyk|abandoned cart|rekomendacj\w* produkt|preferencj\w* zakup|kampani/i;

export function servesMarketing(a: { name: string; purposes: readonly string[] }): boolean {
  return [a.name, ...a.purposes].some((s) => MARKETING.test(s));
}

/**
 * Where no word said "marketing" but the basis is a legitimate interest or consent, the notice must
 * not stay silent: the shop is asked whether the data are also used for direct marketing.
 */
function marketingQuestion(a: RopaActivityConfig): string | undefined {
  if (servesMarketing(a)) return undefined;
  if (!a.legalBasis.some((b) => b === 'legitimate_interests' || b === 'consent')) return undefined;
  return FILL(
    'czy używasz tych danych także do marketingu bezpośredniego (oferty, rabaty, przypomnienia o koszyku, rekomendacje)? Jeśli tak, wstaw osobny akapit o sprzeciwie wobec marketingu (art. 21 ust. 2 do 4 RODO). Jeśli nie, usuń to pole',
  );
}

function requirementText(bases: readonly LegalBasis[], explicitConsent = false): string {
  if (explicitConsent) {
    return FILL(
      'które dane są wymagane ustawą (podaj przepis) albo potrzebne do umowy, a które, w tym dane o zdrowiu, podajesz na podstawie zgody, czyli dobrowolnie, i co się stanie, gdy ktoś ich nie poda',
    );
  }
  // One sentence about all the data is true only when one basis stands behind it
  // (Art. 13(2)(e) GDPR; a recruitment set mixes a statutory list with consent).
  // A legitimate interest beside a statute may be about other data than the statute asks for.
  const counted = bases.filter(
    (b) =>
      REQUIREMENT_BASES.includes(b) ||
      (b === 'legitimate_interests' && bases.includes('legal_obligation')),
  );
  if (counted.length > 1) {
    return FILL(
      'osobno dla każdej podstawy: które dane są wymagane ustawą (podaj przepis), które są potrzebne do umowy, a które podaje się dobrowolnie, i co się stanie, gdy ktoś ich nie poda',
    );
  }
  if (bases.includes('contract')) {
    return 'Dane potrzebne do zawarcia i wykonania umowy podajesz dobrowolnie, ale bez nich nie możemy jej zawrzeć ani wykonać. Podanie innych danych jest dobrowolne.';
  }
  if (bases.includes('legal_obligation')) {
    return `Podanie danych jest wymogiem ustawowym: ${FILL('przepis, z którego wynika obowiązek')}.`;
  }
  if (bases.includes('consent')) {
    return 'Podanie danych jest dobrowolne.';
  }
  return FILL(
    'czy podanie danych jest wymogiem ustawowym lub umownym albo warunkiem zawarcia umowy oraz jakie są skutki ich niepodania',
  );
}

/** A blank that keeps the text of a `TODO: ...` value, so the shop is told what to decide. */
function fillOf(s: string | undefined, generic: string): string {
  if (!isTodo(s)) return s as string;
  const what = (s ?? '').trim().replace(/^TODO:?\s*/, '');
  return FILL(what === '' ? generic : what);
}

const NO_TRANSFER_CHECK = FILL(
  'sprawdź u każdego dostawcy i wybierz: „Nie przekazujemy danych poza Europejski Obszar Gospodarczy.” albo podaj państwo i podstawę przekazania',
);

/** A transfer on a decision of the Commission has no safeguards to copy (Art. 13(1)(f) GDPR). */
const COMMISSION_DECISION =
  /decyzj\w* (Komisji|o stwierdzeniu)|stwierdzając\w* odpowiedni|adekwatn|adequacy|Data Privacy Framework|\bDPF\b/i;

function transfersText(all: readonly RopaActivityConfig['transfers'][number][]): string {
  const known = all.filter((t) => t.country !== TRANSFER_UNKNOWN);
  if (known.length === 0) return NO_TRANSFER_CHECK;
  const list = known.map((t) => {
    const country = fillOf(t.country, 'państwo, do którego przekazujesz dane');
    const safeguard = t.safeguard;
    if (safeguard === undefined || isTodo(safeguard)) {
      // The copy of the safeguards (Art. 13(1)(f)) exists only for clauses or other safeguards, not for a decision of
      // the Commission: the sentence stands inside the blank, for the owner to keep where it is true.
      const what = fillOf(t.safeguard, 'mechanizm z rozdziału V RODO').slice(0, -1);
      return `${country} (zabezpieczenie: ${what}. Jeśli wybierzesz standardowe klauzule umowne albo inne zabezpieczenie, a nie decyzję Komisji Europejskiej, dopisz: „kopię zabezpieczeń możesz uzyskać, pisząc na adres kontaktowy administratora”])`;
    }
    const copy = COMMISSION_DECISION.test(safeguard)
      ? ''
      : '; kopię zabezpieczeń możesz uzyskać, pisząc na adres kontaktowy administratora';
    return `${country} (zabezpieczenie: ${safeguard}${copy})`;
  });
  // One known transfer must not hide the question about the other providers and their sub-processors.
  return `${list.join('; ')}; ${FILL('sprawdź też pozostałych odbiorców i ich podwykonawców')}`;
}

function informationClause(input: DocumentPackInput): DraftFile {
  const { ropa, asOf } = input;
  const out: string[] = [
    HEADER('Klauzula informacyjna (art. 13 RODO)', asOf),
    FILL(
      'to wskazówka dla Ciebie, usuń ją przed publikacją. Klauzulę przekazujesz osobie w chwili zbierania od niej danych: w formularzu rejestracji, w polityce prywatności, w stopce e-maila albo w umowie. Jeśli dane pochodzą z innego źródła niż od osoby, stosuje się art. 14 RODO (podaj też kategorie danych i źródło)',
    ),
    '',
    '## Kto przetwarza Twoje dane',
    '',
    controllerBlock(ropa, input.noDpo),
    '',
  ];
  const acts = activities(ropa);
  if (acts.length === 0) {
    out.push(
      '## Cel i podstawa prawna',
      '',
      FILL(
        'cel przetwarzania i podstawa prawna z art. 6 ust. 1 RODO; uzupełnij stonekeep.ropa.yaml i wygeneruj ponownie',
      ),
      '',
    );
  }
  for (const a of acts) {
    out.push(`## ${isTodo(a.name) ? FILL('nazwa czynności przetwarzania') : a.name}`, '');
    const purposes = a.purposes.filter((p) => !isTodo(p));
    // What nobody has decided is asked for, and nothing is concluded from it.
    const bases = a.legalBasis.filter((b) => b !== UNKNOWN_BASIS);
    out.push(
      `**Cel:** ${purposes.length > 0 ? purposes.join('; ') : FILL('cel przetwarzania')}`,
      '',
      `**Podstawa prawna:** ${bases.length > 0 ? bases.map((b) => legalBasisLabel('pl', b)).join('; ') : FILL('podstawa prawna z art. 6 ust. 1 RODO')}`,
    );
    if (a.legalBasis.includes('legitimate_interests')) {
      out.push(
        '',
        `**Nasz prawnie uzasadniony interes:** ${FILL('na czym polega, np. dochodzenie roszczeń, bezpieczeństwo usługi')}`,
      );
    }
    if (a.specialCategoryConditions.length > 0) {
      out.push(
        '',
        `**Przesłanka dla danych szczególnych kategorii:** ${a.specialCategoryConditions
          .map((c) => specialConditionLabel('pl', c))
          .join('; ')}`,
      );
    }
    const recipients = a.recipients.filter((r) => !isTodo(r));
    out.push(
      '',
      `**Odbiorcy danych:** ${
        recipients.length > 0
          ? recipients.join('; ')
          : `podmioty przetwarzające dane na nasze zlecenie, np. ${FILL('dostawca hostingu, poczty e-mail, systemu księgowego')}`
      }`,
      '',
      `**Przekazywanie poza Europejski Obszar Gospodarczy:** ${transfersText(a.transfers)}`,
      '',
      `**Okres przechowywania:** ${val(a.retention, 'jak długo przechowujesz dane albo kryteria ustalania tego okresu')}`,
      '',
      `**Czy musisz podać dane:** ${requirementText(bases, hasExplicitConsent(a))}`,
      '',
      '**Twoje prawa.** Masz prawo do:',
      '',
      ...rightsFor(bases, hasExplicitConsent(a)).map((r) => `- ${r}`),
      ...(bases.length < a.legalBasis.length
        ? [
            `- ${FILL('prawa, które zależą od podstawy prawnej: przenoszenie danych, sprzeciw, cofnięcie zgody')}`,
          ]
        : []),
      '',
    );
    if (servesMarketing(a)) {
      out.push(
        `**Sprzeciw wobec marketingu.** Jeśli przetwarzamy Twoje dane na potrzeby marketingu bezpośredniego, możesz w każdej chwili wnieść sprzeciw, także wobec profilowania związanego z takim marketingiem. Nie musisz podawać przyczyn, a my przestaniemy używać danych w tym celu (art. 21 ust. 2 i 3 RODO).${a.legalBasis.includes('consent') ? ' Jeśli wysyłkę opieramy na Twojej zgodzie, możesz ją też po prostu wycofać.' : ''}`,
        '',
      );
    } else {
      const q = marketingQuestion(a);
      if (q) out.push(q, '');
    }
  }
  out.push(
    '## Zautomatyzowane decyzje',
    '',
    FILL(
      'sprawdź i wybierz: „Nie podejmujemy decyzji opartych wyłącznie na zautomatyzowanym przetwarzaniu, w tym profilowaniu, które wywołują wobec Ciebie skutki prawne lub w podobny sposób istotnie na Ciebie wpływają.” albo opisz takie decyzje (art. 22 RODO)',
    ),
    '',
  );
  return {
    path: 'klauzula-informacyjna.md',
    title: 'Klauzula informacyjna',
    content: `${out.join('\n').trimEnd()}\n`,
  };
}

function requestProcedure(input: DocumentPackInput): DraftFile {
  const m = RODO_FACTS.dsarDeadlineMonths;
  const ext = RODO_FACTS.dsarExtensionMonths;
  const content = `${HEADER('Procedura obsługi wniosków osób, których dane dotyczą', input.asOf)}
Dotyczy wniosków o dostęp, sprostowanie, usunięcie, ograniczenie, przeniesienie danych i sprzeciw (art. 15–22 RODO).

## Terminy

| Krok | Termin | Podstawa |
| --- | --- | --- |
| Odpowiedź na wniosek | bez zbędnej zwłoki, najpóźniej w ciągu ${m} miesiąca od otrzymania | art. 12 ust. 3 RODO |
| Przedłużenie (złożony wniosek lub wiele wniosków) | o kolejne ${ext} miesiące; poinformuj osobę o przedłużeniu i jego przyczynach w ciągu pierwszego miesiąca | art. 12 ust. 3 RODO |
| Informacja o odmowie | niezwłocznie, najpóźniej w ciągu ${m} miesiąca od otrzymania, z podaniem powodów oraz pouczeniem o skardze do Prezesa UODO i o sądzie | art. 12 ust. 4 RODO |

Obsługa wniosku jest bezpłatna. Przy wnioskach ewidentnie nieuzasadnionych lub nadmiernych możesz pobrać rozsądną opłatę albo odmówić; to Ty musisz to wykazać (art. 12 ust. 5 RODO).

## Kroki

1. **Przyjęcie.** Zapisz datę wpływu, kanał (e-mail, formularz, pismo) i sygnaturę, np. \`DSR-${input.asOf.slice(0, 4)}-001\`. Termin upływa w dniu o tej samej dacie następnego miesiąca (gdy go brak: w ostatnim dniu miesiąca). Jeśli to sobota, niedziela lub święto: w następnym dniu roboczym. To nie jest 30 dni.
2. **Weryfikacja tożsamości.** Jeśli masz uzasadnione wątpliwości, poproś o dodatkowe informacje (art. 12 ust. 6 RODO). Wybierz najmniej inwazyjny sposób, np. zalogowanie na konto albo link na znany adres e-mail. Kopia dowodu co do zasady jest nadmierna. Samo pytanie o tożsamość nie zatrzymuje automatycznie terminu: podstawę zapisuje administrator.
3. **Ustalenie zakresu.** Sprawdź, gdzie są dane osoby: \`stonekeep discover\` pokazuje tabele i powiązania, mapa danych pokazuje kolumny.
4. **Realizacja.**
   - Dostęp i kopia danych (art. 15): \`stonekeep export --subject-env SUBJECT_ID -o eksport.zip\`. Do kopii dołącz informacje z art. 15 ust. 1 i 2 (cele, kategorie, konkretni odbiorcy, okres przechowywania, prawa, źródło danych, zautomatyzowane decyzje, zabezpieczenia przy przekazaniu poza EOG).
   - Sprostowanie (art. 16): popraw dane i potwierdź osobie.
   - Dostęp i usunięcie w jednym wniosku: najpierw wydaj kopię, potem usuwaj.
   - Usunięcie (art. 17): \`stonekeep delete --subject-env SUBJECT_ID\` pokazuje plan (próba), \`--apply\` wykonuje. Dane, które musisz zachować (np. faktury z przepisów podatkowych), Stonekeep odłącza od osoby zgodnie z regułami retencji. Wyjątki od prawa do usunięcia: art. 17 ust. 3 RODO (m.in. obowiązek prawny, ustalenie, dochodzenie lub obrona roszczeń).
   - Ograniczenie (art. 18), przeniesienie (art. 20), sprzeciw (art. 21; marketing bezpośredni kończysz od razu, bez oceny): ${FILL('opisz, jak realizujesz te prawa w swoim systemie')}.
5. **Odbiorcy.** O sprostowaniu, usunięciu lub ograniczeniu poinformuj odbiorców, którym ujawniono dane (art. 19 RODO). Raport \`stonekeep delete\` pokazuje, co zrobiono w połączonych usługach, a co zostało do wykonania ręcznie; wniosek zamknij dopiero wtedy, gdy raport na to pozwala.
6. **Odpowiedź.** Odpowiedz w formie, w jakiej przyszedł wniosek, chyba że osoba prosi inaczej (art. 12 ust. 3). Wzory pism: folder \`odpowiedzi/\`.
7. **Dokumentacja.** Zachowaj wniosek, odpowiedź i dowód wykonania (rozliczalność, art. 5 ust. 2 RODO). Konsola Stonekeep zapisuje historię wniosku i dziennik audytu.

## Osoba odpowiedzialna

${FILL('kto przyjmuje wnioski i kto zatwierdza usunięcia; w małym zespole może to być jedna osoba')}
`;
  return { path: 'procedura-wnioskow.md', title: 'Procedura obsługi wniosków', content };
}

function letters(input: DocumentPackInput): DraftFile[] {
  const sign = `\n${FILL('miejscowość, data')}\n\n${FILL('podpis, imię i nazwisko, stanowisko')}\n`;
  const to = `${FILL('imię i nazwisko osoby')}\n${FILL('adres e-mail lub pocztowy')}\n\nSygnatura: ${FILL('np. DSR-2026-001')}\n`;
  const ctrl = val(input.ropa?.controller.name, 'nazwa administratora');
  return [
    {
      path: 'odpowiedzi/dostep-do-danych.md',
      title: 'Odpowiedź na wniosek o dostęp',
      content: `${HEADER('Odpowiedź na wniosek o dostęp do danych (art. 15 RODO)', input.asOf)}
${to}
Dzień dobry,

w odpowiedzi na Pani/Pana wniosek z dnia ${FILL('data wniosku')} potwierdzamy, że ${ctrl} przetwarza Pani/Pana dane osobowe. W załączeniu przekazujemy kopię danych (plik ${FILL('nazwa pliku, np. eksport.zip')}).

Informacje o przetwarzaniu:

- cele przetwarzania: ${FILL('cele')};
- kategorie danych: ${FILL('kategorie danych')};
- odbiorcy danych: ${FILL('konkretne nazwy; same kategorie tylko wtedy, gdy odbiorców nie da się ustalić')};
- okres przechowywania: ${FILL('okres lub kryteria')};
- przekazywanie do państw trzecich lub organizacji międzynarodowych i zabezpieczenia (art. 15 ust. 2 RODO): ${FILL('„nie przekazujemy” albo państwo i zabezpieczenie')};
- źródło danych, jeśli nie zebraliśmy ich od Pani/Pana: ${FILL('źródło albo „dane zebraliśmy bezpośrednio od Pani/Pana”')};
- zautomatyzowane podejmowanie decyzji, w tym profilowanie: ${FILL('nie stosujemy / opis')}.

Przysługuje Pani/Panu prawo do sprostowania, usunięcia lub ograniczenia przetwarzania danych, prawo sprzeciwu oraz prawo wniesienia skargi do Prezesa Urzędu Ochrony Danych Osobowych (${RODO_FACTS.uodoAddress}).
${sign}`,
    },
    {
      path: 'odpowiedzi/usuniecie-danych.md',
      title: 'Potwierdzenie usunięcia danych',
      content: `${HEADER('Potwierdzenie usunięcia danych (art. 17 RODO)', input.asOf)}
${to}
Dzień dobry,

informujemy, że zgodnie z Pani/Pana wnioskiem z dnia ${FILL('data wniosku')} usunęliśmy Pani/Pana dane osobowe w zakresie: ${FILL('jakie dane i z jakich systemów')}, w dniu ${FILL('data wykonania')}.

${FILL('jeśli część danych zachowano: „Nie usunęliśmy: [jakie dane]. Zachowujemy je do [data lub kryterium], ponieważ [konkretny przepis, art. 17 ust. 3 lit. b RODO, albo konkretne roszczenia, art. 17 ust. 3 lit. e RODO]. W tym zakresie nie możemy spełnić wniosku. Przysługuje Pani/Panu skarga do Prezesa Urzędu Ochrony Danych Osobowych oraz prawo do skorzystania ze środków ochrony prawnej przed sądem.”')}

${FILL('wybierz jedno: „O usunięciu poinformowaliśmy odbiorców, którym ujawniliśmy dane (art. 19 RODO).” albo „Nie ujawnialiśmy danych żadnym odbiorcom.” albo wyjaśnij, że poinformowanie okazało się niemożliwe lub wymagałoby niewspółmiernie dużego wysiłku')}
${sign}`,
    },
    {
      path: 'odpowiedzi/przedluzenie-terminu.md',
      title: 'Przedłużenie terminu odpowiedzi',
      content: `${HEADER('Informacja o przedłużeniu terminu (art. 12 ust. 3 RODO)', input.asOf)}
${to}
Dzień dobry,

otrzymaliśmy Pani/Pana wniosek z dnia ${FILL('data wniosku')}. Ze względu na ${FILL('przyczyna: złożony charakter wniosku lub liczba wniosków')} termin odpowiedzi zostaje przedłużony o ${RODO_FACTS.dsarExtensionMonths} miesiące, zgodnie z art. 12 ust. 3 RODO. Odpowiedź otrzyma Pani/Pan najpóźniej do dnia ${FILL('nowa data')}.
${sign}`,
    },
    {
      path: 'odpowiedzi/odmowa.md',
      title: 'Odmowa realizacji wniosku',
      content: `${HEADER('Informacja o odmowie realizacji wniosku (art. 12 ust. 4 RODO)', input.asOf)}
${to}
Dzień dobry,

po rozpatrzeniu Pani/Pana wniosku z dnia ${FILL('data wniosku')} informujemy, że nie możemy go zrealizować ${FILL('w całości / w części')}, ponieważ ${FILL('uzasadnienie i podstawa, np. art. 17 ust. 3 lit. b RODO: obowiązek przechowywania dokumentacji wynikający z przepisów podatkowych')}.

Przysługuje Pani/Panu prawo wniesienia skargi do Prezesa Urzędu Ochrony Danych Osobowych (${RODO_FACTS.uodoAddress}) oraz prawo do skorzystania ze środków ochrony prawnej przed sądem.
${sign}`,
    },
  ];
}

function breachProcedure(input: DocumentPackInput): DraftFile {
  const h = RODO_FACTS.breachNotifyHours;
  const content = `${HEADER('Procedura postępowania w przypadku naruszenia ochrony danych', input.asOf)}
Naruszenie ochrony danych osobowych to naruszenie bezpieczeństwa prowadzące do przypadkowego lub niezgodnego z prawem zniszczenia, utracenia, zmodyfikowania, nieuprawnionego ujawnienia lub nieuprawnionego dostępu do danych osobowych (art. 4 pkt 12 RODO). Przykłady: wyciek bazy, zgubiony laptop bez szyfrowania, e-mail z danymi wysłany do złej osoby, atak ransomware.

## Pierwsze ${h} godziny

| Kiedy | Co zrobić |
| --- | --- |
| Od razu | Zgłoś zdarzenie osobie odpowiedzialnej: ${input.incidentContact ? input.incidentContact : FILL('kto, telefon, e-mail')}. Zapisz godzinę stwierdzenia naruszenia: od niej liczy się termin. |
| Pierwsze godziny | Ogranicz skutki: odbierz dostęp, zmień hasła i klucze, odetnij podatność, zabezpiecz dowody (logi). |
| Do 24 h | Oceń zakres: \`stonekeep breach --tables <tabele> --aware <data i godzina stwierdzenia, np. 2026-11-08T09:30:00+01:00> --lang pl\` albo strona „Incydenty” w konsoli. Ustal kategorie danych, liczbę osób i rekordów. |
| Do 24 h | Oceń ryzyko dla osób (nie dla firmy): czy możliwa kradzież tożsamości, strata finansowa, dyskryminacja, utrata poufności. |
| Do ${h} h | Zgłoś naruszenie właściwemu organowi (zwykle Prezesowi UODO, formularz na stronie UODO), chyba że ryzyko dla osób jest mało prawdopodobne; uzasadnienie zapisz. Jeśli nie znasz jeszcze wszystkich faktów, zgłoś to, co wiesz, i uzupełniaj (art. 33 ust. 4). |
| Bez zbędnej zwłoki | Jeśli ryzyko jest wysokie: zawiadom osoby, których dane dotyczą, prostym językiem (art. 34). |
| Zawsze | Wpisz zdarzenie do rejestru naruszeń, także jeśli nie zgłaszasz go do UODO (art. 33 ust. 5). |

Jeśli działasz jako podmiot przetwarzający (np. utrzymujesz system klienta), zawiadom administratora bez zbędnej zwłoki (art. 33 ust. 2) i nie zgłaszaj naruszenia do UODO w jego imieniu, chyba że administrator pisemnie Cię do tego upoważnił.

## Co musi zawierać zgłoszenie (art. 33 ust. 3 RODO)

1. Charakter naruszenia, w miarę możliwości kategorie i przybliżoną liczbę osób oraz wpisów danych.
2. Imię i nazwisko oraz dane kontaktowe inspektora ochrony danych lub innego punktu kontaktowego.
3. Możliwe konsekwencje naruszenia.
4. Środki zastosowane lub proponowane w celu zaradzenia naruszeniu i zminimalizowania skutków.

Projekt zgłoszenia z punktami 1–4 tworzy \`stonekeep breach\`.

## Kiedy nie trzeba zawiadamiać osób (art. 34 ust. 3 RODO)

- dane były skutecznie zabezpieczone, np. zaszyfrowane, a klucz nie wyciekł;
- zastosowano środki, które eliminują prawdopodobieństwo wysokiego ryzyka;
- zawiadomienie wymagałoby niewspółmiernie dużego wysiłku (wtedy komunikat publiczny).

Jak oceniać ryzyko i zgłaszać naruszenia: wytyczne EROD 9/2022 (zgłaszanie naruszeń) i 01/2021 (przykłady naruszeń), dostępne na ${LEGAL_SOURCES.edpb.url}. Formularz zgłoszenia i aktualny kanał (strona UODO, biznes.gov.pl) sprawdź na ${LEGAL_SOURCES.uodo.url}; zgłoszenie po terminie wymaga wyjaśnienia przyczyn opóźnienia (art. 33 ust. 1 RODO).
`;
  return { path: 'procedura-naruszen.md', title: 'Procedura naruszeń', content };
}

function breachRegister(input: DocumentPackInput): DraftFile {
  const content = `${HEADER('Rejestr naruszeń ochrony danych osobowych (art. 33 ust. 5 RODO)', input.asOf)}
Wpisuj każde naruszenie, także to, którego nie zgłaszasz do UODO; wtedy wpisz uzasadnienie braku zgłoszenia.

| Nr | Data i godzina stwierdzenia | Opis zdarzenia | Kategorie danych | Liczba osób | Liczba rekordów | Ocena ryzyka | Zgłoszenie do UODO (data albo powód braku) | Zawiadomienie osób (data albo powód braku) | Podjęte środki |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | | | | | | | | | |
| 2 | | | | | | | | | |
| 3 | | | | | | | | | |
`;
  return { path: 'rejestr-naruszen.md', title: 'Rejestr naruszeń', content };
}

function authorisation(input: DocumentPackInput): DraftFile {
  const scope = activities(input.ropa)
    .filter((a) => !isTodo(a.name))
    .map((a) => `- ${a.name}`);
  const categories = [...new Set(input.datamap.fields.map((f) => f.category))]
    .sort(compareStrings)
    .map((c) => `- ${dataCategoryLabel('pl', c)}`);
  const content = `${HEADER('Upoważnienie do przetwarzania danych osobowych', input.asOf)}
Na podstawie art. 29 i art. 32 ust. 4 RODO osoba, która ma dostęp do danych osobowych, przetwarza je wyłącznie na polecenie administratora. Upoważnienie dokumentuje to polecenie. Wystaw je każdej osobie z dostępem do danych produkcyjnych: pracownikom, współpracownikom B2B, stażystom.

${FILL('miejscowość, data')}

**Administrator:** ${val(input.ropa?.controller.name, 'nazwa administratora')}

Upoważniam Panią/Pana **${FILL('imię i nazwisko')}** do przetwarzania danych osobowych w zakresie czynności:

${scope.length > 0 ? scope.join('\n') : `- ${FILL('czynności przetwarzania z rejestru')}`}

obejmującym kategorie danych:

${categories.length > 0 ? categories.join('\n') : `- ${FILL('kategorie danych')}`}

Zakres dostępu w systemach: ${FILL('np. odczyt w panelu administracyjnym, dostęp do bazy produkcyjnej tylko w trybie odczytu')}.

Upoważnienie obowiązuje od ${FILL('data')} do ${FILL('data albo „odwołania”')}.

${FILL('podpis administratora')}

---

**Oświadczenie osoby upoważnionej**

Oświadczam, że zapoznałam/zapoznałem się z zasadami ochrony danych osobowych obowiązującymi u administratora, zobowiązuję się przetwarzać dane wyłącznie w zakresie upoważnienia i zachować je w tajemnicy, także po ustaniu współpracy.

${FILL('data, podpis')}
`;
  return { path: 'upowaznienie-do-przetwarzania.md', title: 'Upoważnienie', content };
}

/** The recipients the presets name as processors; the others (payments, couriers, hand-written) may be controllers. */
const isProcessorLike = (r: string): boolean => /podmiot przetwarzający/i.test(r);

function processorChecklist(input: DocumentPackInput): DraftFile {
  const recipients = [
    ...new Set(activities(input.ropa).flatMap((a) => a.recipients.filter((r) => !isTodo(r)))),
  ];
  const content = `${HEADER('Umowa powierzenia przetwarzania danych: lista kontrolna (art. 28 RODO)', input.asOf)}
Umowę powierzenia zawierasz z każdym podmiotem, który przetwarza dane osobowe na Twoje zlecenie: hosting, poczta e-mail, newsletter, biuro rachunkowe, CRM, helpdesk, programista z dostępem do bazy produkcyjnej. Duzi dostawcy publikują gotowe umowy (DPA); sprawdź je według tej listy.

${recipients.length > 0 ? `**Odbiorcy z Twojego rejestru.** Najpierw ustal rolę każdego z nich. Umowę powierzenia zawierasz tylko z tym, kto przetwarza dane w Twoim imieniu. Operator płatności albo kurier może być odrębnym administratorem:\n\n${recipients.map((r) => `- [ ] ${r}: ${isProcessorLike(r) ? 'sprawdź umowę powierzenia' : 'sprawdź rolę w regulaminie lub umowie'}`).join('\n')}\n` : ''}
## Umowa musi określać (art. 28 ust. 3 RODO)

- [ ] przedmiot i czas trwania przetwarzania
- [ ] charakter i cel przetwarzania
- [ ] rodzaj danych osobowych i kategorie osób, których dane dotyczą
- [ ] obowiązki i prawa administratora

## Podmiot przetwarzający zobowiązuje się do (art. 28 ust. 3 lit. a–h)

- [ ] a) przetwarzania danych wyłącznie na udokumentowane polecenie administratora, także w zakresie przekazywania danych do państwa trzeciego
- [ ] b) zapewnienia, że osoby upoważnione zobowiązały się do zachowania tajemnicy
- [ ] c) stosowania środków bezpieczeństwa z art. 32 RODO
- [ ] d) korzystania z dalszych podmiotów przetwarzających tylko za zgodą administratora (art. 28 ust. 2 i 4)
- [ ] e) pomocy w realizacji praw osób, których dane dotyczą (wnioski z rozdziału III)
- [ ] f) pomocy w wywiązaniu się z obowiązków z art. 32–36 (bezpieczeństwo, naruszenia, DPIA)
- [ ] g) usunięcia lub zwrotu danych po zakończeniu usług, zgodnie z decyzją administratora
- [ ] h) udostępnienia informacji potrzebnych do wykazania zgodności i umożliwienia audytów

## Jeśli to Ty jesteś podmiotem przetwarzającym

Freelancer lub software house, który utrzymuje system klienta i ma dostęp do jego danych, jest zwykle podmiotem przetwarzającym. Wtedy:

- podpisz z klientem umowę powierzenia (powyższa lista działa w obie strony);
- prowadź rejestr kategorii czynności przetwarzania dokonywanych w imieniu administratora (art. 30 ust. 2 RODO), chyba że korzystasz ze zwolnienia z art. 30 ust. 5;
- o naruszeniu informuj klienta bez zbędnej zwłoki (art. 33 ust. 2 RODO);
- pracuj na danych zamaskowanych, gdy to możliwe: \`stonekeep mask\` tworzy kopię bazy bez prawdziwych danych.
`;
  return { path: 'umowa-powierzenia-checklista.md', title: 'Umowa powierzenia', content };
}

function retention(input: DocumentPackInput): DraftFile {
  const rows = activities(input.ropa).map(
    (a) =>
      `| ${val(a.name, 'czynność')} | ${a.entities.length > 0 ? a.entities.map((e) => `\`${e}\``).join(', ') : FILL('tabele')} | ${val(a.retention, 'okres')} | ${FILL('jak usuwasz: ręcznie, zadanie cykliczne, stonekeep delete')} |`,
  );
  const sensitive = [
    ...new Set(
      input.datamap.fields.filter((f) => SPECIAL_CATEGORIES.has(f.category)).map((f) => f.entity),
    ),
  ];
  const content = `${HEADER('Okresy przechowywania danych', input.asOf)}
Dane przechowujesz nie dłużej, niż jest to niezbędne do celów przetwarzania (zasada ograniczenia przechowywania, art. 5 ust. 1 lit. e RODO). Okresy pochodzą z rejestru czynności przetwarzania.

| Czynność | Tabele | Okres przechowywania | Sposób usuwania |
| --- | --- | --- | --- |
${rows.length > 0 ? rows.join('\n') : `| ${FILL('czynność')} | ${FILL('tabele')} | ${FILL('okres')} | ${FILL('sposób')} |`}

## Nie zapomnij o

- **kopiach zapasowych:** ${FILL('jak długo trzymasz backupy i jak usuwasz z nich dane po wniosku o usunięcie')};
- **logach aplikacji i serwera** (adresy IP, e-maile w logach): ${FILL('np. 30–90 dni')};
- **środowiskach testowych:** nie kopiuj danych produkcyjnych; użyj \`stonekeep mask\`.
${sensitive.length > 0 ? `\nTabele z danymi szczególnych kategorii: ${sensitive.map((e) => `\`${e}\``).join(', ')}. Wymagają przesłanki z art. 9 ust. 2 RODO i ograniczonego dostępu. Okres ustal według celu i przepisów, które Cię dotyczą.\n` : ''}`;
  return { path: 'okresy-przechowywania.md', title: 'Okresy przechowywania', content };
}

function index(files: readonly DraftFile[], input: DocumentPackInput): DraftFile {
  const content = `${HEADER('Pakiet dokumentów RODO', input.asOf)}
Wzory dla małego zespołu lub jednoosobowej firmy. Pola do uzupełnienia są oznaczone jako \`[UZUPEŁNIJ: …]\`. Po zmianie rejestru (\`stonekeep.ropa.yaml\`) wygeneruj pakiet ponownie: \`stonekeep dokumenty --force\`.

## Dokumenty

${files.map((f) => `- [${f.title}](${f.path})`).join('\n')}

## Najważniejsze terminy

| Obowiązek | Termin | Podstawa |
| --- | --- | --- |
| Odpowiedź na wniosek osoby | ${RODO_FACTS.dsarDeadlineMonths} miesiąc (+${RODO_FACTS.dsarExtensionMonths} miesiące w uzasadnionych przypadkach) | art. 12 ust. 3 RODO |
| Zgłoszenie naruszenia do Prezesa UODO | bez zbędnej zwłoki, w miarę możliwości do ${RODO_FACTS.breachNotifyHours} godzin od stwierdzenia, chyba że ryzyko jest mało prawdopodobne | art. 33 ust. 1 RODO |
| Zawiadomienie osób przy wysokim ryzyku | bez zbędnej zwłoki | art. 34 ust. 1 RODO |
| Informacja przy zbieraniu danych | w momencie zbierania | art. 13 ust. 1 RODO |

Kary: za naruszenie praw osób, zasad przetwarzania i przekazywania danych do państw trzecich do ${(RODO_FACTS.maxFineEur / 1_000_000).toFixed(0)} mln euro, a w przypadku przedsiębiorstwa do ${RODO_FACTS.maxFinePercent}% rocznego światowego obrotu, przy czym zastosowanie ma kwota wyższa (art. 83 ust. 5 RODO); za naruszenie obowiązków administratora i podmiotu przetwarzającego (m.in. art. 8, 11, 25–39, 42 i 43, w tym zgłoszenie naruszenia) do ${(RODO_FACTS.maxFineLowerEur / 1_000_000).toFixed(0)} mln euro, a w przypadku przedsiębiorstwa do ${RODO_FACTS.maxFineLowerPercent}%, także według kwoty wyższej (art. 83 ust. 4 RODO). W praktyce organ bierze pod uwagę m.in. charakter naruszenia, współpracę i podjęte środki (art. 83 ust. 2).

## Źródła prawa

${Object.values(LEGAL_SOURCES)
  .map((s) => `- [${s.title.pl}](${s.url})`)
  .join('\n')}

## Porady dla Twojego projektu

\`stonekeep porady\` sprawdza mapę danych i rejestr i podpowiada, co poprawić, z odwołaniem do przepisów.

Stonekeep pomaga wypełniać obowiązki RODO, ale nie gwarantuje zgodności z prawem i nie zastępuje porady prawnej.
`;
  return { path: 'README.md', title: 'Spis dokumentów', content };
}

const WHEN: Record<string, string> = {
  'README.md': 'Spis wszystkich dokumentów i najważniejsze terminy w jednym miejscu.',
  'klauzula-informacyjna.md':
    'Wklej do polityki prywatności i pokaż przy formularzach, gdzie zbierasz dane (rejestracja, zamówienie, newsletter).',
  'procedura-wnioskow.md':
    'Gdy ktoś pyta, jakie masz jego dane, albo prosi o ich usunięcie. Odpowiadasz bez zbędnej zwłoki, najpóźniej w ciągu miesiąca od otrzymania.',
  'odpowiedzi/dostep-do-danych.md': 'Gotowa odpowiedź, gdy ktoś prosi o kopię swoich danych.',
  'odpowiedzi/usuniecie-danych.md': 'Potwierdzenie dla osoby, której dane usunąłeś.',
  'odpowiedzi/przedluzenie-terminu.md':
    'Gdy wniosek jest skomplikowany albo wniosków jest wiele: w ciągu pierwszego miesiąca informujesz o przedłużeniu i jego przyczynach (najwyżej o 2 miesiące).',
  'odpowiedzi/odmowa.md':
    'Gdy nie możesz spełnić prośby, np. musisz trzymać faktury z powodu przepisów podatkowych.',
  'procedura-naruszen.md':
    'Na wypadek wycieku danych: co robić od pierwszej godziny. Wydrukuj i miej pod ręką.',
  'rejestr-naruszen.md': 'Zapisuj tu każdy incydent, nawet drobny. Organ może o to zapytać.',
  'upowaznienie-do-przetwarzania.md':
    'Dla każdej osoby (pracownik, współpracownik), która ma dostęp do danych klientów.',
  'umowa-powierzenia-checklista.md':
    'Sprawdź, czy umowy z hostingiem, mailingiem, księgową itp. zawierają wymagane punkty.',
  'okresy-przechowywania.md': 'Jak długo trzymasz dane i kiedy je usuwasz.',
};

/** Every text inside of a value, changed in the same way. */
function cleaned<T>(value: T, how: (text: string) => string): T {
  if (typeof value === 'string') return how(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => cleaned(v, how)) as T;
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, cleaned(v, how)])) as T;
}

/** Generate the Polish RODO document pack. Pure: returns files, writes nothing. */
export function generateDocumentPack(given: DocumentPackInput): DocumentFile[] {
  // names from the schema and words from the record go into every file: cleaned once, here
  const input: DocumentPackInput = {
    ...given,
    datamap: cleaned(given.datamap, printable),
    ropa: given.ropa && {
      ...cleaned(given.ropa, printableText),
      activities: given.ropa.activities.map((a) => ({
        ...cleaned(a, printableText),
        entities: a.entities.map(printable),
      })),
    },
  };
  const files = [
    informationClause(input),
    requestProcedure(input),
    ...letters(input),
    breachProcedure(input),
    breachRegister(input),
    authorisation(input),
    processorChecklist(input),
    retention(input),
  ];
  return [index(files, input), ...files].map((f) => ({ ...f, when: WHEN[f.path] ?? '' }));
}
