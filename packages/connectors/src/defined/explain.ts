/**
 * Checks a description of a service without any call to the network and says every error in Polish,
 * for the person who writes such a file.
 */
import type { ZodIssue } from 'zod';
import { oneLine, serviceDefinitionSchema, type ServiceDefinition } from './schema.js';

/** The messages the schema gives itself, in Polish. */
const OWN_MESSAGES: Readonly<Record<string, string>> = {
  'needs {id}': 'brakuje {id}, czyli miejsca na numer wpisu',
  'needs notFound':
    'przy result: one trzeba podać notFound, czyli udokumentowaną odpowiedź „nie ma”',
  'a list needs paging, or complete: true when the service gives it whole':
    'lista wymaga paging albo complete: true, gdy dokumentacja mówi, że usługa oddaje całą listę naraz',
  'one record has no rows': 'przy result: one nie podaje się paging ani rowsAt',
  'the search has to use {value}': 'wyszukiwanie musi używać {value}: adresu albo numeru osoby',
  'POST and body go together': 'method: POST i body podaje się razem',
  'codeAt and code go together': 'codeAt i code podaje się razem',
  'needs {secret} exactly once':
    'format musi zawierać {secret} dokładnie raz, na przykład Bearer {secret}',
  'must not leave the host': 'ścieżka nie może zawierać .. ani //',
  'codeAt or keyAt, not both': 'w notFound podaje się codeAt z code albo keyAt, nie oba naraz',
  'holds no person': 'to wywołanie nie może zawierać {id} ani {value}',
  'reading back needs record.read': 'readBack: true wymaga record.read',
  'rowsKeyed needs a list with rowsAt and rowAt':
    'rowsKeyed: true wymaga result: list oraz pól rowsAt i rowAt',
  'this paging is for a search read by GET':
    'stronicowanie link działa tylko przy wyszukiwaniu metodą GET',
  'oneOf holds a value of another form': 'oneOf zawiera wartość w innej postaci niż form',
  reserved: 'tego nagłówka nie można ustawić w opisie',
  'one line':
    'tekst musi być w jednej linii: bez znaku nowej linii, tabulatora, znaków sterujących i znaków zmiany kierunku pisma',
};

/** What a pattern of the form allows, by the message of the form or by the name of the field. */
const ALLOWED: Readonly<Record<string, string>> = {
  'must be a path such as /v3/contacts/{id}':
    'ścieżka zaczyna się od / i ma tylko litery, cyfry oraz znaki _ - . / { }, na przykład /v3/contacts/{id}',
  'is not a plain field path':
    'nazwa pola w odpowiedzi usługi: litery, cyfry i _, a poziomy oddziela kropka, na przykład data.email',
  'must be a host name, with at most one {setting} in front':
    'sama nazwa hosta małymi literami, bez https:// i bez ścieżki, na przykład api.moj-crm.example; na początku może stać jedno {ustawienie}',
  id: 'mała litera, a po niej małe litery, cyfry, - albo _; razem od 2 do 31 znaków, na przykład moj-crm',
  checkedOn: 'data w postaci RRRR-MM-DD, na przykład 2026-12-27',
  header: 'nazwa nagłówka: litera, a po niej litery, cyfry albo -',
  url: 'pełny adres strony dokumentacji, zaczynający się od https://',
};
const KIND_PL: Readonly<Record<string, string>> = {
  string: 'tekst',
  number: 'liczba',
  integer: 'liczba całkowita',
  boolean: 'true albo false',
  array: 'lista',
  object: 'obiekt',
  undefined: 'nic',
  null: 'null',
};
const kindPl = (k: string): string => KIND_PL[k] ?? k;

function issuePl(i: ZodIssue): string {
  const field = String(i.path[i.path.length - 1] ?? '');
  switch (i.code) {
    case 'invalid_type':
      return i.received === 'undefined'
        ? `pole jest wymagane (${kindPl(i.expected)})`
        : `zły rodzaj wartości: ma być ${kindPl(i.expected)}, jest ${kindPl(i.received)}`;
    case 'unrecognized_keys':
      return `nieznane pola: ${i.keys.join(', ')}. Sprawdź pisownię; dozwolone pola pokazuje przykład w przewodniku`;
    case 'invalid_enum_value':
      return `dozwolone wartości: ${i.options.join(', ')}`;
    case 'invalid_literal':
      return `dozwolona wartość: ${String(i.expected)}`;
    case 'invalid_union':
    case 'invalid_union_discriminator':
      return i.path.includes('name')
        ? 'każda pozycja to nazwa jednego pola z całym imieniem i nazwiskiem albo para dwóch pól, na przykład "name" albo ["first_name", "last_name"]'
        : i.path.includes('auth')
          ? 'auth.kind musi być jednym z: header, basic, token'
          : i.path.includes('paging')
            ? 'paging.kind musi być jednym z: page, offset, cursor, link'
            : 'wartość nie pasuje do żadnej z dozwolonych postaci: tekst, liczba albo (w body) lista i obiekt';
    case 'invalid_string':
      if (i.validation === 'url') return ALLOWED['url'] ?? '';
      if (typeof i.validation === 'object' && 'startsWith' in i.validation)
        return `tekst musi zaczynać się od ${i.validation.startsWith}`;
      return `niedozwolony zapis. Dozwolone: ${
        ALLOWED[i.message] ??
        ALLOWED[field] ??
        'litery, cyfry i znaki _ . - bez spacji, w długości podanej w przewodniku'
      }`;
    case 'too_small':
      return i.type === 'string'
        ? `tekst jest za krótki: najmniej ${String(i.minimum)} znaków`
        : i.type === 'array'
          ? `za mało pozycji: najmniej ${String(i.minimum)}`
          : `za mało: najmniej ${String(i.minimum)}`;
    case 'too_big':
      return i.type === 'string'
        ? `tekst jest za długi: najwyżej ${String(i.maximum)} znaków`
        : i.type === 'array'
          ? `za dużo pozycji: najwyżej ${String(i.maximum)}`
          : `za dużo: najwyżej ${String(i.maximum)}`;
    default:
      return OWN_MESSAGES[i.message] ?? `niepoprawna wartość (${i.message})`;
  }
}

export interface DefinitionVerdict {
  ok: boolean;
  /** One line per error: where, what is wrong and what is allowed. Empty when the description passes. */
  problemsPl: string[];
  /** Things that pass the check and are probably not what the author meant. */
  warningsPl: string[];
  /** Said with the errors when more may come after they are repaired. */
  notePl?: string;
}

const NAME_PART = /first|last|given|family|sur|imi[eę]|nazwisk|fname|lname/i;

function warnings(d: ServiceDefinition): string[] {
  const out: string[] = [];
  const names = d.record.find.fields.name;
  const plain = names.filter((n): n is string => typeof n === 'string');
  if (plain.filter((n) => NAME_PART.test(n)).length >= 2)
    out.push(
      `record.find.fields.name: pola ${plain.join(' i ')} wyglądają na osobne imię i nazwisko, a zapisane obok siebie znaczą „każde z nich to całe imię i nazwisko”, ` +
        `więc żadne się nie zgodzi i każdy wpis skończy się pytaniem. Jeśli razem tworzą jedno imię i nazwisko, zapisz je jako parę: [[${plain.map((n) => `"${n}"`).join(', ')}]]`,
    );
  if (d.record.erase !== undefined)
    out.push(
      'record.erase: w definicji własnej to pole niczego nie włącza. Stonekeep w takiej usłudze niczego nie usuwa i podaje krok ręczny z manualPl; pole możesz pominąć',
    );
  if (
    d.record.find.notFound !== undefined &&
    d.record.find.notFound.codeAt === undefined &&
    d.record.find.notFound.keyAt === undefined
  )
    out.push(
      'record.find.notFound: bez codeAt i code albo keyAt każda odpowiedź 404 przy wyszukiwaniu jest nierozstrzygnięta, a kopia danych po takiej odpowiedzi kończy się jako „nie wiadomo, sprawdź ręcznie”. Jeśli dokumentacja pokazuje treść odpowiedzi 404, podaj ją',
    );
  if (d.record.find.result === 'list' && d.record.find.fault === undefined)
    out.push(
      'record.find.fault: opis nie podaje, jak usługa oznacza błąd w odpowiedzi 200. Stonekeep stosuje wtedy tylko znaki domyślne: pole error albo errors z treścią, success: false oraz status o wartości error albo failed. Po takiej odpowiedzi wynik to „nie wiadomo, sprawdź ręcznie”, a nie „nie znaleziono”. Jeśli dokumentacja usługi podaje własny znak błędu, wpisz go w fault',
    );
  return out.map(oneLine);
}

/** `text` is the content of the file. Nothing is called and nothing is written. */
export function explainDefinitionPl(text: string): DefinitionVerdict {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return { ok: false, problemsPl: ['plik: to nie jest poprawny JSON'], warningsPl: [] };
  }
  const r = serviceDefinitionSchema.safeParse(input);
  if (r.success) return { ok: true, problemsPl: [], warningsPl: warnings(r.data) };
  // The rules between fields are looked at only when every field alone is right: say that more may come.
  const fieldsOnly = r.error.issues.every((i) => i.code !== 'custom');
  return {
    ok: false,
    // a refused text is quoted nowhere, and a name of a field is made visible
    problemsPl: r.error.issues.map((i) => oneLine(`${i.path.join('.') || 'plik'}: ${issuePl(i)}`)),
    warningsPl: [],
    ...(fieldsOnly && {
      notePl:
        'To błędy pojedynczych pól. Zależności między polami (na przykład paging przy liście albo {id} w ścieżce) są sprawdzane dopiero, gdy każde pole z osobna jest poprawne, więc po poprawce sprawdzenie może pokazać kolejne.',
    }),
  };
}
