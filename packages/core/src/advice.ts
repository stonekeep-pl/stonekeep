/**
 * Project-specific RODO advice for small teams: what the data map and the record of
 * processing say about the project, what to do next, and which articles apply.
 * Advice is a checklist for a human, not a legal opinion.
 */
import {
  LEGAL_SOURCES,
  art,
  formatArticle,
  formatRecital,
  RODO_FACTS,
  type ArticleRef,
  type LegalLanguage,
} from './legal.js';
import { servesMarketing } from './documents.js';
import { printable } from './review-types.js';
import { buildRopa, SPECIAL_CATEGORIES, type RopaConfig } from './ropa.js';
import type { DataMap, DataMapField } from './types.js';

export type AdviceSeverity = 'high' | 'medium' | 'low';

export interface Advice {
  id: string;
  severity: AdviceSeverity;
  title: string;
  why: string;
  action: string;
  /** Article references, already formatted ("art. 30 RODO"). */
  refs: string[];
  /** Data map field ids the advice is about, if any. */
  fields?: string[];
}

export interface AdviceInput {
  datamap: DataMap;
  /** Parsed record of processing, if the project has one. */
  ropa?: RopaConfig | undefined;
  /** True when a Stonekeep CI check is configured (GitHub workflow or GitLab job). */
  hasCi: boolean;
  /** True when the document pack (`stonekeep dokumenty`) exists. */
  hasDocuments: boolean;
  language?: LegalLanguage;
}

const PLAINTEXT_PASSWORD = /(^|_)(password|passwd|pwd|haslo|parola|jelszo)$/;
const HASHED = /(hash|digest|bcrypt|argon|scrypt|encrypted|enc)/;

interface Texts {
  title: string;
  why: string;
  action: string;
}

type Catalog = Record<string, (arg: string) => Texts>;

const PL: Catalog = {
  noRopa: () => ({
    title: 'Brak rejestru czynności przetwarzania',
    why: `Administrator prowadzi rejestr czynności przetwarzania. Zwolnienie dla podmiotów zatrudniających mniej niż ${RODO_FACTS.ropaExemptionEmployees} osób nie obejmuje przetwarzania, które nie ma charakteru sporadycznego, więc w praktyce rejestr dotyczy prawie każdej aplikacji. Przepis się zmieni: 16 grudnia 2026 r. podpisano nowy art. 30 ust. 5. Gdy wejdzie w życie (20. dnia po ogłoszeniu w Dzienniku Urzędowym UE), firma, która zatrudnia mniej niż ${RODO_FACTS.ropaExemptionEmployeesAdopted} osób, będzie prowadzić rejestr tylko dla czynności, które mogą powodować wysokie ryzyko (art. 35), oraz tam, gdzie musi wyznaczyć inspektora (art. 37 ust. 1 lit. b lub c). Spis danych nadal pomaga odpowiadać na wnioski osób.`,
    action:
      'Utwórz szablon: stonekeep ropa --init --lang pl, uzupełnij go i wygeneruj rejestr: stonekeep ropa -o rejestr.md',
  }),
  ropaTodo: (n) => ({
    title: 'Rejestr zawiera nieuzupełnione pola (TODO)',
    why: `Pozycji do uzupełnienia: ${n}. Rejestr musi wskazywać m.in. cele, kategorie osób i planowane terminy usunięcia danych.`,
    action: 'Uzupełnij wszystkie wartości TODO w stonekeep.ropa.yaml.',
  }),
  uncovered: (list) => ({
    title: 'Dane osobowe poza rejestrem',
    why: `Tabele z danymi osobowymi, których nie obejmuje żadna czynność przetwarzania: ${list}. Każde przetwarzanie musi mieć cel i podstawę prawną.`,
    action:
      'Dopisz te tabele do odpowiednich czynności (entities) w stonekeep.ropa.yaml albo usuń zbędne dane.',
  }),
  specialNoCondition: (list) => ({
    title: 'Dane szczególnych kategorii bez przesłanki z art. 9',
    why: `Czynności: ${list}. Przetwarzanie danych o zdrowiu i innych szczególnych kategorii jest co do zasady zakazane, chyba że zachodzi jedna z przesłanek z art. 9 ust. 2.`,
    action:
      'Wskaż specialCategoryConditions w stonekeep.ropa.yaml i sprawdź, czy potrzebna jest ocena skutków (DPIA).',
  }),
  transfer: (list) => ({
    title: 'Przekazanie danych poza EOG: rejestr nie nazywa podstawy',
    why: `Przekazania, dla których rejestr nie nazywa mechanizmu: ${list}. Każde przekazanie do państwa trzeciego potrzebuje podstawy z rozdziału V RODO, np. decyzji stwierdzającej odpowiedni stopień ochrony albo standardowych klauzul umownych. Sam rejestr musi dokumentować zabezpieczenia tylko dla przekazań z art. 49 ust. 1 akapit drugi (art. 30 ust. 1 lit. e); w pozostałych przypadkach to wskazówka, nie brak rejestru.`,
    action:
      'Sprawdź w umowie z dostawcą, na czym opiera się przekazanie, i wpisz to w polu safeguard (np. "EU-US Data Privacy Framework" lub "SCC 2021/914").',
  }),
  noSecurity: () => ({
    title: 'Brak opisu środków bezpieczeństwa',
    why: 'Rejestr powinien zawierać ogólny opis technicznych i organizacyjnych środków bezpieczeństwa, a administrator musi je faktycznie stosować.',
    action:
      'Dodaj securityMeasures do stonekeep.ropa.yaml (np. szyfrowanie, kopie zapasowe, kontrola dostępu, logowanie dostępu).',
  }),
  nationalId: (list) => ({
    title: 'Przechowujesz numery PESEL',
    why: `Pola: ${list}. Numer PESEL jednoznacznie identyfikuje osobę i ułatwia kradzież tożsamości. Zbieraj go tylko wtedy, gdy wymaga tego przepis lub umowa (zasada minimalizacji).`,
    action:
      'Sprawdź, czy PESEL jest niezbędny; jeśli tak, szyfruj kolumnę, nie wypisuj jej w logach i maskuj w środowisku testowym (stonekeep mask).',
  }),
  idNumber: (list) => ({
    title: 'Przechowujesz numery dokumentów lub numery identyfikacyjne osób',
    why: `Pola: ${list}. Taki numer wskazuje konkretną osobę i może ułatwić podszycie się pod nią. Zbieraj go tylko wtedy, gdy jest naprawdę potrzebny (zasada minimalizacji).`,
    action:
      'Sprawdź, czy ten numer jest niezbędny; jeśli tak, szyfruj kolumnę, nie wypisuj jej w logach i maskuj w środowisku testowym (stonekeep mask).',
  }),
  taxNumber: (list) => ({
    title: 'Przechowujesz numery NIP lub inne numery firm',
    why: `Pola: ${list}. Numer spółki zwykle nie jest daną osobową, ale numer osoby prowadzącej jednoosobową działalność gospodarczą wskazuje konkretnego człowieka. Sama nazwa kolumny nie mówi, czyje to numery.`,
    action:
      'Ustal, czy są tam osoby prowadzące działalność; jeśli tak, uwzględnij to pole w rejestrze czynności i ogranicz dostęp do niego.',
  }),
  plainPassword: (list) => ({
    title: 'Kolumna wygląda na hasło w postaci jawnej',
    why: `Pola: ${list}. Hasła muszą być przechowywane wyłącznie jako skrót (np. argon2id lub bcrypt). Wyciek jawnych haseł często powoduje wysokie ryzyko dla osób.`,
    action:
      'Zmień kolumnę na skrót hasła (np. password_hash z argon2id) i wymuś zmianę haseł, jeśli jawne hasła były kiedykolwiek zapisane.',
  }),
  special: (list) => ({
    title: 'Przetwarzasz dane o zdrowiu lub inne szczególne kategorie',
    why: `Pola: ${list}. Wymagają przesłanki z art. 9 ust. 2. Przy przetwarzaniu na dużą skalę potrzebna jest ocena skutków (DPIA), a jeśli to główna działalność, także inspektor ochrony danych. W innych przypadkach sprawdź, czy ryzyko jest wysokie (art. 35 ust. 1).`,
    action:
      'Sprawdź wykaz operacji wymagających DPIA opublikowany przez Prezesa UODO, ogranicz dostęp do tych kolumn i rozważ wyznaczenie IOD.',
  }),
  financial: (list) => ({
    title: 'Przechowujesz dane finansowe',
    why: `Pola: ${list}. Ich wyciek grozi oszustwami finansowymi, więc wymaga silniejszych zabezpieczeń. Danych kart płatniczych dotyczy też standard branżowy PCI DSS.`,
    action:
      'Nie przechowuj pełnych numerów kart (użyj dostawcy płatności i tokenów), szyfruj numery rachunków i ogranicz dostęp.',
  }),
  minors: (list) => ({
    title: 'Data urodzenia: sprawdź, czy usługa jest dla dzieci',
    why: `Pola: ${list}. Jeśli oferujesz usługi online dzieciom i opierasz się na zgodzie, w Polsce zgodę za dziecko poniżej ${RODO_FACTS.childConsentAgePL} lat wyraża rodzic lub opiekun.`,
    action:
      'Jeśli potrzebujesz tylko pełnoletności, przechowuj informację "18+" zamiast pełnej daty urodzenia.',
  }),
  online: (list) => ({
    title: 'Adresy IP i identyfikatory urządzeń to dane osobowe',
    why: `Pola: ${list}. Identyfikatory internetowe mogą pozwolić zidentyfikować osobę. Pliki cookies i podobne technologie (poza niezbędnymi do działania usługi) wymagają też zgody na podstawie art. 399 Prawa komunikacji elektronicznej.`,
    action:
      'Określ okres przechowywania logów z adresami IP (np. 30–90 dni) i sprawdź baner cookies.',
  }),
  processors: (list) => ({
    title: 'Odbiorcy danych: sprawdź, z kim potrzebujesz umowy powierzenia',
    why: `Odbiorcy w rejestrze: ${list}. Umowy z elementami z art. 28 ust. 3 wymaga ten, kto przetwarza dane w Twoim imieniu, np. hosting, system mailingowy lub biuro rachunkowe. Operator płatności albo kurier może być odrębnym administratorem: sprawdź jego regulamin. Wtedy potrzebujesz podstawy do przekazania danych, a nie umowy powierzenia.`,
    action:
      'Sprawdź umowy według listy kontrolnej: stonekeep dokumenty (plik umowa-powierzenia-checklista.md).',
  }),
  noDpo: () => ({
    title: 'Rozważ wyznaczenie inspektora ochrony danych (IOD)',
    why: 'Projekt przetwarza dane szczególnych kategorii, a rejestr nie wskazuje IOD. Wyznaczenie IOD jest obowiązkowe m.in. przy przetwarzaniu takich danych na dużą skalę jako głównej działalności.',
    action: `Oceń skalę przetwarzania; jeśli IOD jest wymagany, wyznacz go, zawiadom Prezesa UODO w ciągu ${RODO_FACTS.dpoNotifyDays} dni (art. 10 ustawy o ochronie danych osobowych, formularz elektroniczny) i dodaj sekcję dpo w stonekeep.ropa.yaml.`,
  }),
  directMarketing: (list) => ({
    title:
      'Oferty e-mailem, SMS-em lub telefonem: sprawdź zgodę z Prawa komunikacji elektronicznej',
    why: `Czynności związane z marketingiem bez zgody jako podstawy: ${list}. Wysyłasz oferty e-mailem, SMS-em lub telefonicznie? Niezależnie od podstawy z RODO potrzebujesz uprzedniej zgody odbiorcy (art. 398 ust. 1 Prawa komunikacji elektronicznej). Zgodę można wyrazić także przez udostępnienie adresu elektronicznego w celu przesyłania informacji handlowej na ten adres (art. 398 ust. 2). Czy Twój formularz to spełnia, to pytanie do prawnika. Zgoda z tej ustawy to coś innego niż podstawa z art. 6 RODO, więc jedno nie zastępuje drugiego. To wskazówka do sprawdzenia, nie rozstrzygnięcie: zakres przepisu zależy od rodzaju wiadomości i odbiorcy.`,
    action:
      'Sprawdź, jak zbierasz zgodę na takie wiadomości (osobny, niezaznaczony domyślnie wybór), i opisz ją w rejestrze. Przy wątpliwościach zapytaj prawnika.',
  }),
  noCi: () => ({
    title: 'Brak automatycznej kontroli w CI',
    why: 'Bez kontroli w CI nowe kolumny z danymi osobowymi trafiają do produkcji bez przeglądu, a mapa danych i rejestr przestają być aktualne.',
    action:
      'Dodaj workflow: stonekeep init --ci github (albo zadanie GitLab z stonekeep init --ci gitlab).',
  }),
  noDocuments: () => ({
    title: 'Przygotuj pakiet dokumentów RODO',
    why: 'Także mała firma musi informować osoby, odpowiadać na wnioski i dokumentować naruszenia. Spisane procedury pomagają to wykazać (art. 5 ust. 2 RODO).',
    action: 'Wygeneruj wzory uzupełnione danymi z rejestru: stonekeep dokumenty',
  }),
};

const EN: Catalog = {
  noRopa: () => ({
    title: 'No record of processing activities',
    why: `Controllers keep a record of processing. The exemption for bodies employing fewer than ${RODO_FACTS.ropaExemptionEmployees} people does not cover processing that is not occasional, so in practice it rarely applies to an application. The rule is about to change: a new Art. 30(5) was signed on 16 December 2026. Once it is in force (the 20th day after publication in the Official Journal), a company employing fewer than ${RODO_FACTS.ropaExemptionEmployeesAdopted} people keeps the record only for processing likely to result in a high risk (Art. 35) and where it must appoint a DPO (Art. 37(1)(b) or (c)). A list of your data still helps you answer requests.`,
    action:
      'Create the template with stonekeep ropa --init, fill it in, then run stonekeep ropa -o ropa.md',
  }),
  ropaTodo: (n) => ({
    title: 'The record still contains TODO values',
    why: `Items to complete: ${n}. The record must state purposes, categories of data subjects and erasure time limits, among others.`,
    action: 'Replace every TODO in stonekeep.ropa.yaml.',
  }),
  uncovered: (list) => ({
    title: 'Personal data outside the record',
    why: `Tables with personal data that no processing activity covers: ${list}. Every processing operation needs a purpose and a legal basis.`,
    action:
      'Add these tables to the right activities (entities) in stonekeep.ropa.yaml, or delete data you do not need.',
  }),
  specialNoCondition: (list) => ({
    title: 'Special-category data without an Art. 9 condition',
    why: `Activities: ${list}. Processing health and other special-category data is prohibited unless an Art. 9(2) condition applies.`,
    action:
      'Set specialCategoryConditions in stonekeep.ropa.yaml and check whether a DPIA is required.',
  }),
  transfer: (list) => ({
    title: 'Transfer outside the EEA: the record names no ground',
    why: `Transfers whose mechanism the record does not name: ${list}. Every third-country transfer needs a ground of Chapter V GDPR, e.g. an adequacy decision or standard contractual clauses. The record itself must document safeguards only for transfers under the second subparagraph of Art. 49(1) (Art. 30(1)(e)); otherwise this is advice, not a gap of the record.`,
    action:
      'Check in the provider contract what the transfer rests on and write it in safeguard (e.g. "EU-US Data Privacy Framework" or "SCC 2021/914").',
  }),
  noSecurity: () => ({
    title: 'No security measures described',
    why: 'The record should describe technical and organisational security measures, and the controller must actually apply them.',
    action:
      'Add securityMeasures to stonekeep.ropa.yaml (e.g. encryption, backups, access control, access logging).',
  }),
  nationalId: (list) => ({
    title: 'You store PESEL numbers',
    why: `Fields: ${list}. A PESEL number uniquely identifies a person and enables identity theft. Collect it only when a law or contract requires it (data minimisation).`,
    action:
      'Check whether PESEL is necessary; if so, encrypt the column, keep it out of logs and mask it in staging (stonekeep mask).',
  }),
  idNumber: (list) => ({
    title: 'You store document numbers or ID numbers of people',
    why: `Fields: ${list}. Such a number points to one person and can make impersonation easier. Collect it only when it is really needed (data minimisation).`,
    action:
      'Check whether the number is necessary; if so, encrypt the column, keep it out of logs and mask it in staging (stonekeep mask).',
  }),
  taxNumber: (list) => ({
    title: 'You store tax numbers (NIP) or other company numbers',
    why: `Fields: ${list}. The number of a company is usually not personal data, but the number of a sole trader points to one person. The column name alone does not say whose numbers they are.`,
    action:
      'Find out whether there are sole traders among them; if so, include this field in the record of processing and limit access to it.',
  }),
  plainPassword: (list) => ({
    title: 'A column looks like a plaintext password',
    why: `Fields: ${list}. Passwords must be stored only as a hash (e.g. argon2id or bcrypt). A leak of plaintext passwords often puts people at high risk.`,
    action:
      'Store a password hash instead (e.g. password_hash with argon2id) and force a reset if plaintext passwords were ever stored.',
  }),
  special: (list) => ({
    title: 'You process health or other special-category data',
    why: `Fields: ${list}. This needs an Art. 9(2) condition. Processing on a large scale needs a DPIA, and a DPO as well if it is your core activity. In other cases check whether the risk is high (Art. 35(1)).`,
    action:
      'Check the UODO list of operations requiring a DPIA, restrict access to these columns and consider appointing a DPO.',
  }),
  financial: (list) => ({
    title: 'You store financial data',
    why: `Fields: ${list}. A leak enables financial fraud, so stronger safeguards are expected. Card data is also covered by the PCI DSS industry standard.`,
    action:
      'Do not store full card numbers (use a payment provider and tokens); encrypt account numbers and restrict access.',
  }),
  minors: (list) => ({
    title: 'Date of birth: check whether the service targets children',
    why: `Fields: ${list}. For online services offered to children and based on consent, in Poland a parent or guardian consents for a child under ${RODO_FACTS.childConsentAgePL}.`,
    action:
      'If you only need to know a user is an adult, store an "18+" flag instead of the full date of birth.',
  }),
  online: (list) => ({
    title: 'IP addresses and device identifiers are personal data',
    why: `Fields: ${list}. Online identifiers can identify a person. Cookies and similar technologies (other than strictly necessary ones) also need consent under Art. 399 of the Polish Electronic Communications Law.`,
    action:
      'Set a retention period for logs with IP addresses (e.g. 30–90 days) and review the cookie banner.',
  }),
  processors: (list) => ({
    title: 'Recipients: check where you need a processing agreement',
    why: `Recipients in the record: ${list}. An agreement with the Art. 28(3) elements is needed with whoever processes data on your behalf, e.g. hosting, a mailing system or an accounting office. A payment operator or a courier may be a separate controller: check its terms. Then you need a basis for passing the data on, not a processing agreement.`,
    action:
      'Review agreements with the checklist from stonekeep dokumenty (umowa-powierzenia-checklista.md).',
  }),
  noDpo: () => ({
    title: 'Consider appointing a data protection officer (DPO)',
    why: 'The project processes special-category data and the record names no DPO. A DPO is mandatory, among others, when such data is processed on a large scale as a core activity.',
    action: `Assess the scale; if a DPO is required, appoint one, notify UODO within ${RODO_FACTS.dpoNotifyDays} days (Art. 10 of the Polish Data Protection Act, electronic form) and add the dpo section to stonekeep.ropa.yaml.`,
  }),
  directMarketing: (list) => ({
    title: 'Offers by e-mail, SMS or phone: check the consent required by Polish telecom law',
    why: `Activities that serve marketing without consent as their basis: ${list}. Do you send offers by e-mail, SMS or phone? Whatever the GDPR basis, Art. 398(1) of the Polish Electronic Communications Law requires the recipient's prior consent. Consent may also be given by providing an electronic address so that commercial information is sent to it (Art. 398(2)). Whether your form does that is a question for a lawyer. That consent is not the Art. 6 GDPR basis, so one does not replace the other. This is a pointer to check, not a ruling: the scope depends on the kind of message and the recipient.`,
    action:
      'Check how you collect consent for such messages (a separate choice, not ticked by default) and describe it in the record. When in doubt, ask a lawyer.',
  }),
  noCi: () => ({
    title: 'No automated check in CI',
    why: 'Without a CI check new personal-data columns reach production unreviewed, and the data map and record go stale.',
    action:
      'Add the workflow: stonekeep init --ci github (or a GitLab job with stonekeep init --ci gitlab).',
  }),
  noDocuments: () => ({
    title: 'Prepare a RODO document pack',
    why: 'Even a small company has to inform people, answer their requests and document breaches. Written procedures help you show it (Art. 5(2) GDPR).',
    action: 'Generate templates prefilled from the record: stonekeep dokumenty',
  }),
};

const REFS: Record<string, (lang: LegalLanguage) => string[]> = {
  noRopa: (l) => [formatArticle(art(30, 1), l), formatArticle(art(30, 5), l)],
  ropaTodo: (l) => [formatArticle(art(30, 1), l)],
  uncovered: (l) => [
    formatArticle(art(5, 1, 'a'), l),
    formatArticle(art(6, 1), l),
    formatArticle(art(30, 1), l),
  ],
  specialNoCondition: (l) => [formatArticle(art(9, 2), l), formatArticle(art(35), l)],
  transfer: (l) => [
    formatArticle(art(30, 1, 'e'), l),
    formatArticle(art(44), l),
    formatArticle(art(45), l),
    formatArticle(art(46), l),
  ],
  noSecurity: (l) => [formatArticle(art(30, 1, 'g'), l), formatArticle(art(32), l)],
  nationalId: (l) => [
    formatArticle(art(5, 1, 'c'), l),
    formatArticle(art(32), l),
    formatArticle(art(87), l),
  ],
  idNumber: (l) => [formatArticle(art(5, 1, 'c'), l), formatArticle(art(32), l)],
  // recital 14: the GDPR does not cover data of legal persons
  taxNumber: (l) => [formatArticle(art(4), l), formatRecital(14, l), formatArticle(art(30), l)],
  plainPassword: (l) => [formatArticle(art(32, 1), l)],
  special: (l) => [
    formatArticle(art(9), l),
    formatArticle(art(35), l),
    formatArticle(art(37, 1), l),
  ],
  financial: (l) => [formatArticle(art(32), l)],
  minors: (l) => [formatArticle(art(8, 1), l), formatArticle(art(5, 1, 'c'), l)],
  online: (l) => [formatRecital(30, l), formatArticle(art(5, 1, 'e'), l)],
  processors: (l) => [formatArticle(art(28, 3), l)],
  noDpo: (l) => [formatArticle(art(37, 1), l), formatArticle(art(37, 7), l)],
  directMarketing: () => ['art. 398 ust. 1 i 2 Prawa komunikacji elektronicznej'],
  noCi: (l) => [formatArticle(art(25, 1), l)],
  noDocuments: (l) => [
    formatArticle(art(5, 2), l),
    formatArticle(art(13), l),
    formatArticle(art(12, 3), l),
    formatArticle(art(33, 5), l),
  ],
};

const SEVERITY_ORDER: Record<AdviceSeverity, number> = { high: 0, medium: 1, low: 2 };

function countTodos(value: unknown): number {
  if (typeof value === 'string') return value.trim().startsWith('TODO') ? 1 : 0;
  if (Array.isArray(value)) return value.reduce<number>((n, v) => n + countTodos(v), 0);
  if (value !== null && typeof value === 'object') {
    return Object.values(value).reduce<number>((n, v) => n + countTodos(v), 0);
  }
  return 0;
}

const short = (ids: string[], max = 5) =>
  ids.slice(0, max).join(', ') + (ids.length > max ? ` (+${ids.length - max})` : '');

const NUMBER_ADVICE = [
  ['nationalId', 'medium'],
  ['idNumber', 'medium'],
  ['taxNumber', 'low'],
] as const;
/** `nip`, `nip_firmy`, `nrNip`, `regon`; not `snippet`. */
const COMPANY_NUMBER = /(?:^|[^a-z])(?:nip|regon|krs)(?:$|[^a-z])|(?:Nip|Regon|Krs)(?![a-z])/;

function numberAdvice(f: DataMapField): string {
  if (/pesel/i.test(f.field)) return 'nationalId';
  const company = f.rule === 'business-tax-number' || COMPANY_NUMBER.test(f.field);
  return company ? 'taxNumber' : 'idNumber';
}

/** Advice for one project, most severe first. */
export function adviseProject(input: AdviceInput): Advice[] {
  const lang = input.language ?? 'pl';
  const texts = lang === 'pl' ? PL : EN;
  const out: Advice[] = [];
  const add = (id: string, severity: AdviceSeverity, arg = '', fields?: string[]) => {
    const t = texts[id]?.(arg);
    if (!t) return;
    out.push({
      id,
      severity,
      ...t,
      refs: REFS[id]?.(lang) ?? [],
      ...(fields && fields.length > 0 ? { fields } : {}),
    });
  };

  const fields = input.datamap.fields;
  const byCategory = (c: string) => fields.filter((f) => f.category === c).map((f) => f.id);

  // Record of processing
  if (!input.ropa) {
    if (fields.length > 0) add('noRopa', 'high');
  } else {
    const todos = countTodos(input.ropa);
    if (todos > 0) add('ropaTodo', 'medium', String(todos));
    const record = buildRopa(input.ropa, input.datamap);
    if (record.uncoveredEntities.length > 0) {
      add('uncovered', 'medium', short(record.uncoveredEntities));
    }
    const noCondition = record.issues
      .filter((i) => i.code === 'missing-special-category-condition')
      .map((i) => i.activity ?? '');
    if (noCondition.length > 0) add('specialNoCondition', 'high', short(noCondition));
    // A transfer under Art. 49(1) second subparagraph without its documentation is a gap of the
    // record (Art. 30(1)(e)); a ground that is only not named is advice.
    const named = (i: { subject?: string; activity?: string }): string =>
      `${i.subject ?? ''} (${i.activity ?? ''})`;
    const undocumented = record.issues.filter((i) => i.code === 'transfer-without-safeguard');
    const transfers = [...undocumented, ...record.advice].map(named);
    if (transfers.length > 0)
      add('transfer', undocumented.length > 0 ? 'high' : 'medium', short(transfers));
    if (record.issues.some((i) => i.code === 'no-security-measures')) add('noSecurity', 'medium');
    const recipients = [...new Set(input.ropa.activities.flatMap((a) => a.recipients))].filter(
      (r) => !r.startsWith('TODO'),
    );
    if (recipients.length > 0) add('processors', 'medium', short(recipients, 4));
    const marketing = input.ropa.activities
      .filter((a) => servesMarketing(a) && !a.legalBasis.includes('consent'))
      .map((a) => a.name);
    if (marketing.length > 0) add('directMarketing', 'medium', short(marketing));
    const special = fields.some((f) => SPECIAL_CATEGORIES.has(f.category));
    if (special && !input.ropa.dpo) add('noDpo', 'medium');
  }

  // What the data itself says
  const passwords = fields
    .filter((f) => f.category === 'credential')
    .filter((f) => {
      const name = f.field.split('.').pop()?.toLowerCase() ?? '';
      return PLAINTEXT_PASSWORD.test(name) && !HASHED.test(name);
    })
    .map((f) => f.id);
  if (passwords.length > 0) add('plainPassword', 'high', short(passwords), passwords);

  const special = fields.filter((f) => SPECIAL_CATEGORIES.has(f.category)).map((f) => f.id);
  if (special.length > 0) add('special', 'high', short(special), special);

  // Each number has its own advice: what is true of a PESEL is not true of a NIP.
  const numbers = (id: string): string[] =>
    fields.filter((f) => f.category === 'government_id' && numberAdvice(f) === id).map((f) => f.id);
  for (const [id, severity] of NUMBER_ADVICE) {
    const list = numbers(id);
    if (list.length > 0) add(id, severity, short(list), list);
  }

  const fin = byCategory('financial');
  if (fin.length > 0) add('financial', 'medium', short(fin), fin);

  const dob = fields
    .filter(
      (f) =>
        f.rule.includes('date-of-birth') ||
        /urodzen|birth|dob|nasterii|szuletesi/.test(f.field.toLowerCase()),
    )
    .map((f) => f.id);
  if (dob.length > 0) add('minors', 'low', short(dob), dob);

  const online = byCategory('online_identifier');
  if (online.length > 0) add('online', 'low', short(online), online);

  // Process
  if (!input.hasCi && fields.length > 0) add('noCi', 'low');
  if (!input.hasDocuments && fields.length > 0) add('noDocuments', 'low');

  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
}

const SEVERITY_LABEL: Record<LegalLanguage, Record<AdviceSeverity, string>> = {
  pl: { high: 'WYSOKI', medium: 'ŚREDNI', low: 'NISKI' },
  en: { high: 'HIGH', medium: 'MEDIUM', low: 'LOW' },
};

/** Markdown report with links to the official legal sources. */
export function renderAdviceMarkdown(
  advice: readonly Advice[],
  lang: LegalLanguage = 'pl',
): string {
  const pl = lang === 'pl';
  const out: string[] = [
    pl ? '# Porady RODO dla projektu' : '# GDPR advice for the project',
    '',
    pl
      ? '> Lista kontrolna wygenerowana przez Stonekeep na podstawie mapy danych i rejestru. Nie stanowi porady prawnej.'
      : '> Checklist generated by Stonekeep from the data map and the record of processing. Not legal advice.',
    '',
  ];
  if (advice.length === 0) {
    out.push(
      pl
        ? 'Brak uwag. Przejrzyj wynik ręcznie co jakiś czas.'
        : 'Nothing to report. Review by hand from time to time.',
      '',
    );
  }
  advice.forEach((a, i) => {
    out.push(
      `## ${i + 1}. [${SEVERITY_LABEL[lang][a.severity]}] ${a.title}`,
      '',
      printable(a.why),
      '',
      `**${pl ? 'Co zrobić' : 'What to do'}:** ${a.action}`,
      '',
      `${pl ? 'Podstawa' : 'Reference'}: ${a.refs.join(', ')}`,
      '',
    );
  });
  out.push(`## ${pl ? 'Źródła prawa' : 'Legal sources'}`, '');
  for (const s of Object.values(LEGAL_SOURCES)) out.push(`- [${s.title[lang]}](${s.url})`);
  return `${out.join('\n').trimEnd()}\n`;
}

/** Plain-text report for the terminal. */
export function renderAdviceText(advice: readonly Advice[], lang: LegalLanguage = 'pl'): string {
  const pl = lang === 'pl';
  if (advice.length === 0) {
    return `${pl ? 'Brak uwag.' : 'Nothing to report.'}\n`;
  }
  const lines: string[] = [
    pl ? `Porady RODO (${advice.length}):` : `GDPR advice (${advice.length}):`,
    '',
  ];
  advice.forEach((a, i) => {
    lines.push(
      `${i + 1}. [${SEVERITY_LABEL[lang][a.severity]}] ${a.title}`,
      `   ${printable(a.why)}`,
      `   -> ${a.action}`,
      `   ${pl ? 'Podstawa' : 'Reference'}: ${a.refs.join(', ')}`,
      '',
    );
  });
  lines.push(
    pl
      ? `Teksty: ${LEGAL_SOURCES.rodo.url}\n       ${LEGAL_SOURCES.uodoAct.url}`
      : `Texts: ${LEGAL_SOURCES.rodo.url}`,
  );
  return `${lines.join('\n')}\n`;
}

export type { ArticleRef };
