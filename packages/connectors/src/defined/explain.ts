/**
 * Checks a description of a service without any call to the network and says every error in Polish,
 * for the person who writes such a file.
 */
import type { ZodIssue } from 'zod';
import { oneLine, serviceDefinitionSchema } from './schema.js';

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

function issuePl(i: ZodIssue): string {
  switch (i.code) {
    case 'invalid_type':
      return i.received === 'undefined'
        ? 'pole jest wymagane'
        : `zły rodzaj wartości: ma być ${i.expected}, jest ${i.received}`;
    case 'unrecognized_keys':
      return `nieznane pola: ${i.keys.join(', ')}`;
    case 'invalid_enum_value':
      return `dozwolone wartości: ${i.options.join(', ')}`;
    case 'invalid_literal':
      return `dozwolona wartość: ${String(i.expected)}`;
    case 'invalid_union':
    case 'invalid_union_discriminator':
      return 'wartość nie pasuje do żadnej z dozwolonych postaci';
    case 'invalid_string':
      return i.validation === 'url'
        ? 'to nie jest poprawny adres https'
        : 'niedozwolony zapis (znaki albo długość)';
    case 'too_small':
      return `za mało: najmniej ${String(i.minimum)}`;
    case 'too_big':
      return `za dużo: najwyżej ${String(i.maximum)}`;
    default:
      return OWN_MESSAGES[i.message] ?? `niepoprawna wartość (${i.message})`;
  }
}

export interface DefinitionVerdict {
  ok: boolean;
  /** One line per error: where, and what is wrong. Empty when the description passes. */
  problemsPl: string[];
}

/** `text` is the content of the file. Nothing is called and nothing is written. */
export function explainDefinitionPl(text: string): DefinitionVerdict {
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return { ok: false, problemsPl: ['plik: to nie jest poprawny JSON'] };
  }
  const r = serviceDefinitionSchema.safeParse(input);
  if (r.success) return { ok: true, problemsPl: [] };
  return {
    ok: false,
    // a refused text is quoted nowhere, and a name of a field is made visible
    problemsPl: r.error.issues.map((i) => oneLine(`${i.path.join('.') || 'plik'}: ${issuePl(i)}`)),
  };
}
