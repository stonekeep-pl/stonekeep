// The advice about numbers speaks of the number that is really there.
import { describe, expect, it } from 'vitest';
import { adviseProject, parseRopa, type DataMapField } from '../src/index.js';

const field = (entity: string, name: string, rule: string): DataMapField => ({
  id: `${entity}.${name}`,
  entity,
  field: name,
  category: 'government_id',
  rule,
  confidence: 0.9,
  source: 'sql',
  location: { file: 'schema.sql', line: 1 },
});
const NIP = field('firmy', 'nip', 'business-tax-number');
const PESEL = field('klienci', 'pesel', 'cee-government-id');
const PASSPORT = field('goscie', 'nr_paszportu', 'cee-government-id');

const advise = (fields: DataMapField[], language: 'pl' | 'en' = 'pl') =>
  adviseProject({
    datamap: { version: 1, fields },
    hasCi: true,
    hasDocuments: true,
    language,
  }).filter((a) => ['nationalId', 'idNumber', 'taxNumber'].includes(a.id));
const textOf = (a: { title: string; why: string; action: string } | undefined): string =>
  `${a?.title} ${a?.why} ${a?.action}`;

describe('advice about identification numbers', () => {
  it.each(['pl', 'en'] as const)('%s: a field with a NIP only says nothing about PESEL', (lang) => {
    const advice = advise([NIP], lang);
    expect(advice.map((a) => a.id)).toEqual(['taxNumber']);
    expect(textOf(advice[0])).not.toContain('PESEL');
    expect(textOf(advice[0])).toContain('NIP');
    expect(advice[0]?.fields).toEqual(['firmy.nip']);
  });

  it('knows a NIP by its name too, when a person set the category', () => {
    const decided = { ...field('kontrahenci', 'nip_firmy', 'override'), confidence: 1 };
    expect(advise([decided]).map((a) => a.id)).toEqual(['taxNumber']);
  });

  it.each(['pl', 'en'] as const)('%s: a passport is no PESEL either', (lang) => {
    const advice = advise([PASSPORT], lang);
    expect(advice.map((a) => a.id)).toEqual(['idNumber']);
    expect(textOf(advice[0])).not.toMatch(/PESEL|NIP/);
  });

  it('keeps the PESEL text for a PESEL and lists each field once', () => {
    const advice = advise([NIP, PESEL, PASSPORT]);
    const national = advice.find((a) => a.id === 'nationalId');
    expect(textOf(national)).toContain('PESEL');
    expect(national?.fields).toEqual(['klienci.pesel']);
    expect(advice.find((a) => a.id === 'idNumber')?.fields).toEqual(['goscie.nr_paszportu']);
    expect(advice.find((a) => a.id === 'taxNumber')?.fields).toEqual(['firmy.nip']);
  });
});

describe('advice about offers sent by e-mail, SMS or phone (Art. 398 of the Polish Electronic Communications Law)', () => {
  const act = (over: Record<string, unknown>) => ({
    id: 'a',
    name: 'Newsletter',
    purposes: ['Wysyłka newslettera'],
    legalBasis: ['legitimate_interests'],
    dataSubjects: ['Klienci'],
    entities: [],
    retention: 'rok',
    recipients: [],
    ...over,
  });
  const ids = (activities: Record<string, unknown>[], language: 'pl' | 'en' = 'pl') => {
    const ropa = parseRopa({
      version: 1,
      language: 'pl',
      controller: { name: 'Sklep', contact: 'a@b.pl' },
      activities,
    });
    return adviseProject({
      datamap: { version: 1, fields: [PESEL] },
      ropa,
      hasCi: true,
      hasDocuments: true,
      language,
    });
  };

  it('is given for marketing on a legitimate interest, as a pointer with its source', () => {
    const a = ids([act({})]).find((x) => x.id === 'directMarketing');
    expect(a?.refs).toEqual(['art. 398 ust. 1 i 2 Prawa komunikacji elektronicznej']);
    // what the act leaves open is asked, not decided
    expect(textOf(a)).toContain('art. 398 ust. 2');
    expect(textOf(a)).toContain('Czy Twój formularz to spełnia, to pytanie do prawnika.');
    expect(textOf(a)).toContain('uprzedniej zgody odbiorcy');
    expect(textOf(a)).toContain('nie rozstrzygnięcie');
    expect(ids([act({})], 'en').some((x) => x.id === 'directMarketing')).toBe(true);
  });

  it('is not given when consent is the basis, or when nothing is marketing', () => {
    expect(ids([act({ legalBasis: ['consent'] })]).some((x) => x.id === 'directMarketing')).toBe(
      false,
    );
    expect(
      ids([act({ name: 'Reklamacje', purposes: ['Obsługa reklamacji'] })]).some(
        (x) => x.id === 'directMarketing',
      ),
    ).toBe(false);
  });
});
