// The legal sentences of the generated documents, advice and records (review PRAWO-1, 2026-12-20).
// Each change is tested both ways: the sentence is there when it has to be, and not when it would be wrong.
import { describe, expect, it } from 'vitest';
import {
  adviseProject,
  assessCompliance,
  buildRopa,
  complianceCatalog,
  generateDocumentPack,
  parseCompanyProfile,
  parseRopa,
  profileToRopa,
  renderRopaMarkdown,
  type DataMap,
  type DataMapField,
  type RopaInput,
} from '../src/index.js';
import { TRANSFER_UNKNOWN } from '../src/ropa.js';
import { renderDsarTemplate, type DsarVariables } from '../src/dsar/templates-pl.js';
import { checkRole } from '../src/transparency/store.js';

const field = (entity: string, name: string, category: string): DataMapField => ({
  id: `${entity}.${name}`,
  entity,
  field: name,
  category,
  rule: 'test',
  confidence: 0.9,
  source: 'sql',
  location: { file: 'schema.sql', line: 1 },
});

const datamap: DataMap = {
  version: 1,
  fields: [
    field('klienci', 'email', 'contact'),
    field('subskrybenci', 'email', 'contact'),
    field('wizyty', 'diagnoza', 'health'),
  ],
};

const activity = (over: Record<string, unknown>) => ({
  id: 'a',
  name: 'Czynność',
  purposes: ['Obsługa'],
  legalBasis: ['contract'],
  dataSubjects: ['Klienci'],
  entities: ['klienci'],
  retention: 'rok',
  ...over,
});

const ropaWith = (...activities: Record<string, unknown>[]): RopaInput =>
  ({
    version: 1,
    language: 'pl',
    controller: { name: 'Sklep Test', contact: 'rodo@sklep.test' },
    activities,
  }) as RopaInput;

const pack = (ropa: RopaInput | undefined) => {
  const files = generateDocumentPack({
    ropa: ropa ? parseRopa(ropa) : undefined,
    datamap,
    asOf: '2026-12-20',
  });
  return (p: string) => files.find((f) => f.path === p)?.content ?? '';
};

describe('objection against direct marketing (Art. 21(2) to (4) GDPR)', () => {
  const marketing = ropaWith(
    activity({
      id: 'newsletter',
      name: 'Newsletter',
      purposes: ['Wysyłanie newslettera i informacji handlowych'],
      legalBasis: ['consent'],
    }),
    activity({
      id: 'faktury',
      name: 'Faktury',
      purposes: ['Księgowość'],
      legalBasis: ['legal_obligation'],
    }),
  );

  it('is told, as a paragraph of its own, to the activity that serves marketing', () => {
    const clause = pack(marketing)('klauzula-informacyjna.md');
    const part = clause.slice(clause.indexOf('## Newsletter'), clause.indexOf('## Faktury'));
    expect(part).toContain('**Sprzeciw wobec marketingu.**');
    expect(part).toContain('Nie musisz podawać przyczyn');
    expect(part).toContain('art. 21 ust. 2 i 3 RODO');
    // Its own paragraph: a blank line before it, not a line inside the list of rights.
    expect(part).toMatch(/\n\n\*\*Sprzeciw wobec marketingu\.\*\*/);
  });

  it('is not told to an activity that has nothing to do with marketing', () => {
    const clause = pack(marketing)('klauzula-informacyjna.md');
    expect(clause.slice(clause.indexOf('## Faktury'))).not.toContain('Sprzeciw wobec marketingu');
    const plain = pack(ropaWith(activity({})))('klauzula-informacyjna.md');
    expect(plain).not.toContain('marketing');
  });
});

describe('transfers outside the EEA (Art. 13(1)(f) GDPR)', () => {
  it('never says "we do not transfer" when nobody checked: the clause asks the shop', () => {
    const clause = pack(ropaWith(activity({ transfers: [] })))('klauzula-informacyjna.md');
    expect(clause).toContain('[UZUPEŁNIJ: sprawdź u każdego dostawcy i wybierz:');
    expect(clause).toContain('Nie przekazujemy danych poza Europejski Obszar Gospodarczy.');
    expect(clause).not.toMatch(
      /\*\*Przekazywanie poza Europejski Obszar Gospodarczy:\*\* nie przekazujemy/,
    );
    expect(clause).not.toContain('nie przekazujemy danych do państw trzecich.');
  });

  it('names the country and the safeguard when the record has them', () => {
    const clause = pack(
      ropaWith(
        activity({ transfers: [{ country: 'USA', safeguard: 'EU-US Data Privacy Framework' }] }),
      ),
    )('klauzula-informacyjna.md');
    // a decision of the Commission: no copy of safeguards is promised (Art. 13(1)(f) GDPR)
    expect(clause).toContain('USA (zabezpieczenie: EU-US Data Privacy Framework)');
    expect(clause).not.toContain('sprawdź u każdego dostawcy');
  });

  it('a country left as TODO stays a visible blank', () => {
    const clause = pack(ropaWith(activity({ transfers: [{ country: 'TODO: państwo' }] })))(
      'klauzula-informacyjna.md',
    );
    expect(clause).toContain('[UZUPEŁNIJ: państwo]');
    expect(clause).not.toContain('TODO');
  });
});

describe('answer to a request for access (Art. 15(1)(c) and (2) GDPR)', () => {
  const doc = pack(ropaWith(activity({})));

  it('asks for named recipients and for the transfer to third countries', () => {
    const letter = doc('odpowiedzi/dostep-do-danych.md');
    // the instruction stands inside the blank, not in the sentence the person reads
    expect(letter).toContain(
      'odbiorcy danych: [UZUPEŁNIJ: konkretne nazwy; same kategorie tylko wtedy, gdy odbiorców nie da się ustalić]',
    );
    expect(letter).toContain('art. 15 ust. 2 RODO');
    expect(letter).not.toContain('odbiorcy lub kategorie odbiorców');
    expect(doc('procedura-wnioskow.md')).toContain('art. 15 ust. 1 i 2');
    expect(doc('procedura-wnioskow.md')).toContain('konkretni odbiorcy');
  });

  it('the template says "odbiorcy danych", and its blank asks for names', () => {
    const vars: DsarVariables = {
      controllerName: 'Sklep Test',
      contact: 'rodo@sklep.test',
      placeAndDate: 'Kraków, 20 grudnia 2026',
      signature: 'Jan Kowalski',
      requestDate: '1 grudnia 2026',
    };
    const { text, missing } = renderDsarTemplate('access-answer', vars);
    expect(text).toContain('odbiorcy danych: ');
    expect(text).not.toContain('odbiorcy lub kategorie odbiorców');
    expect(missing).toContain('recipients');
    expect(text).toContain(
      'konkretni odbiorcy; same kategorie tylko wtedy, gdy odbiorców nie da się ustalić',
    );
  });
});

describe('letter about erasure (Art. 12(4), 17(3) GDPR)', () => {
  const letter = pack(ropaWith(activity({})))('odpowiedzi/usuniecie-danych.md');

  it('does not claim that everything was erased and gives the instruction when a part is kept', () => {
    expect(letter).toContain('w zakresie: [UZUPEŁNIJ: jakie dane i z jakich systemów]');
    expect(letter).not.toContain('z naszych systemów w dniu');
    expect(letter).toContain('Nie usunęliśmy: [jakie dane]');
    expect(letter).toContain('art. 17 ust. 3 lit. b RODO');
    expect(letter).toContain('art. 17 ust. 3 lit. e RODO');
    expect(letter).toContain('W tym zakresie nie możemy spełnić wniosku');
    expect(letter).toContain('skarga do Prezesa Urzędu Ochrony Danych Osobowych');
    expect(letter).toContain('przed sądem');
  });
});

describe('"do you have to give the data" with several bases (Art. 13(2)(e) GDPR)', () => {
  const clauseOf = (legalBasis: string[]) =>
    pack(ropaWith(activity({ legalBasis })))('klauzula-informacyjna.md');

  it('a recruitment set (statute and consent) asks the shop to answer per basis', () => {
    const c = clauseOf(['legal_obligation', 'consent']);
    expect(c).toContain('[UZUPEŁNIJ: osobno dla każdej podstawy:');
    expect(c).not.toContain('Podanie danych jest wymogiem ustawowym');
    expect(c).not.toContain('Podanie danych jest dobrowolne.');
  });

  it('one basis keeps its own sentence', () => {
    expect(clauseOf(['legal_obligation'])).toContain('Podanie danych jest wymogiem ustawowym');
    expect(clauseOf(['consent'])).toContain('Podanie danych jest dobrowolne.');
    expect(clauseOf(['contract'])).toContain('bez nich nie możemy jej zawrzeć ani wykonać');
  });

  it('a legitimate interest next to the contract does not make the answer unknown', () => {
    const c = clauseOf(['contract', 'legitimate_interests']);
    // The legitimate interest may be about other data (a survey, calls): the sentence says so.
    expect(c).toContain('Dane potrzebne do zawarcia i wykonania umowy podajesz dobrowolnie');
    expect(c).toContain('Podanie innych danych jest dobrowolne.');
    expect(c).not.toContain('osobno dla każdej podstawy');
    expect(c).not.toContain('świadczyć usługi');
  });

  it('a statute together with a legitimate interest is asked per basis, not all declared obligatory', () => {
    const c = clauseOf(['legal_obligation', 'legitimate_interests']);
    expect(c).toContain('[UZUPEŁNIJ: osobno dla każdej podstawy:');
    expect(c).not.toContain('Podanie danych jest wymogiem ustawowym');
  });
});

describe('other sentences of the pack', () => {
  const doc = pack(ropaWith(activity({})));

  it('automated decisions are a blank with the full test of Art. 22, not a default denial', () => {
    const c = doc('klauzula-informacyjna.md');
    expect(c).toContain('w podobny sposób istotnie na Ciebie wpływają');
    expect(c).toContain('(art. 22 RODO)');
    expect(c.split('\n').some((l) => l.startsWith('Nie podejmujemy decyzji'))).toBe(false);
  });

  it('special-category tables ask for an Art. 9(2) condition, not for "shorter" periods', () => {
    const c = pack(ropaWith(activity({ entities: ['wizyty'] })))('okresy-przechowywania.md');
    expect(c).toContain('przesłanki z art. 9 ust. 2 RODO');
    expect(c).toContain('Okres ustal według celu i przepisów');
    expect(c).not.toContain('szczególnie krótkich');
  });

  it('fines are given with "the higher amount" and the undertaking', () => {
    const readme = doc('README.md');
    expect(readme).toContain(
      'a w przypadku przedsiębiorstwa do 4% rocznego światowego obrotu, przy czym zastosowanie ma kwota wyższa (art. 83 ust. 5 RODO)',
    );
    expect(readme).toContain(
      'a w przypadku przedsiębiorstwa do 2%, także według kwoty wyższej (art. 83 ust. 4 RODO)',
    );
  });

  it('the freelancer is "usually" a processor and may use the exemption of Art. 30(5)', () => {
    const c = doc('umowa-powierzenia-checklista.md');
    expect(c).toContain('jest zwykle podmiotem przetwarzającym');
    expect(c).toContain('chyba że korzystasz ze zwolnienia z art. 30 ust. 5');
  });
});

describe('the shop presets (Art. 6(1)(b) and (f) GDPR)', () => {
  const profile = parseCompanyProfile({
    company: { name: 'Sklep Test', email: 'rodo@sklep.test' },
    activities: ['shop', 'invoices'],
    services: ['hosting-eu'],
  });
  const ropa = profileToRopa(profile, datamap);

  it('names the claims as a purpose of their own and the legitimate interest as its basis', () => {
    const shop = ropa?.activities.find((a) => a.id === 'shop');
    expect(shop?.purposes).toContain('Ustalenie, dochodzenie lub obrona roszczeń');
    expect(shop?.legalBasis).toEqual(['contract', 'legitimate_interests']);
    // No note to the owner outside a blank, and the period is a blank to fill: how many years.
    expect(shop?.retention).toContain('[UZUPEŁNIJ: ile lat i od jakiego zdarzenia');
    expect(shop?.retention).not.toMatch(/^[^[]*Potwierdź/);
  });

  it('leaves the invoices alone: the statute is their only basis', () => {
    const inv = ropa?.activities.find((a) => a.id === 'invoices');
    expect(inv?.legalBasis).toEqual(['legal_obligation']);
    expect(inv?.purposes).not.toContain('Ustalenie, dochodzenie lub obrona roszczeń');
  });

  it('the clause tells the legitimate interest and the objection of the person', () => {
    const files = generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' });
    const clause = files.find((f) => f.path === 'klauzula-informacyjna.md')?.content ?? '';
    const shop = clause.slice(clause.indexOf('## Sprzedaż online'), clause.indexOf('## Faktury'));
    expect(shop).toContain('Ustalenie, dochodzenie lub obrona roszczeń');
    expect(shop).toContain('prawnie uzasadniony interes');
    expect(shop).toContain('art. 21 RODO');
  });
});

describe('e-mail sending: the provider in the EEA or outside it', () => {
  const ropaFor = (services: string[]) =>
    profileToRopa(
      parseCompanyProfile({
        company: { name: 'Sklep Test', email: 'rodo@sklep.test' },
        activities: ['newsletter'],
        services,
      }),
      datamap,
    );

  it('a provider in the EEA writes no transfer', () => {
    const a = ropaFor(['mailing-eea'])?.activities[0];
    expect(a?.recipients).toContain('Dostawca usług wysyłki e-mail (podmiot przetwarzający)');
    expect(a?.transfers).toEqual([]);
  });

  it('a provider outside the EEA writes a transfer with the safeguard of Chapter V', () => {
    const t = ropaFor(['mailing-non-eea'])?.activities[0]?.transfers ?? [];
    expect(t).toHaveLength(1);
    // The choice is the owner's: a blank in the clause, not a condition printed to the customer.
    expect(t[0]?.safeguard).toMatch(/^TODO: wybierz jedno:/);
    expect(t[0]?.safeguard).toContain('standardowe klauzule umowne');
    expect(t[0]?.safeguard).not.toContain('jeśli dostawca jest na liście');
  });

  it('the wizard offers the two new answers and no longer the old one', () => {
    const ids = complianceCatalog('pl').services.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining(['mailing-eea', 'mailing-non-eea']));
    expect(ids).not.toContain('mailing');
    expect(
      complianceCatalog('pl').services.find((s) => s.id === 'mailing-non-eea')?.outsideEu,
    ).toBe(true);
    expect(complianceCatalog('pl').services.find((s) => s.id === 'mailing-eea')?.outsideEu).toBe(
      false,
    );
  });

  it('an answer saved before the split is still read, and is neither "EEA" nor "USA"', () => {
    const ropa = ropaFor(['mailing']);
    const a = ropa?.activities[0];
    expect(a?.recipients).toContain('Dostawca usług wysyłki e-mail (podmiot przetwarzający)');
    // It is a transfer waiting to be checked, not the absence of a transfer, and not a guess.
    expect(a?.transfers).toHaveLength(1);
    expect(a?.transfers[0]?.country).toBe(TRANSFER_UNKNOWN);
    expect(a?.transfers[0]?.country).not.toContain('USA');
    expect(a?.transfers[0]?.safeguard).toMatch(/^TODO/);
    const files = generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' });
    const clause = files.find((f) => f.path === 'klauzula-informacyjna.md')?.content ?? '';
    // The same blank as for an empty list: "no transfer" is offered to the owner, not assumed.
    expect(clause).toContain('[UZUPEŁNIJ: sprawdź u każdego dostawcy i wybierz:');
    expect(clause).not.toContain('(zabezpieczenie:');
  });

  it('the console asks the owner to check the old answer; a new answer does not ask', () => {
    const asked = (services: string[], lang: 'pl' | 'en' = 'pl') =>
      assessCompliance(
        parseCompanyProfile({
          company: { name: 'Sklep Test', email: 'rodo@sklep.test' },
          activities: ['newsletter'],
          services,
        }),
        datamap,
        lang,
      ).advice.find((a) => a.id === 'mailingUnknown');
    const old = asked(['mailing']);
    expect(old?.title).toContain('Sprawdź, gdzie ma siedzibę dostawca');
    expect(old?.link).toBe('/firma');
    expect(asked(['mailing'], 'en')?.title).toContain('Check where');
    expect(asked(['mailing-eea'])).toBeUndefined();
    expect(asked(['mailing-non-eea'])).toBeUndefined();
    expect(asked([])).toBeUndefined();
  });
});

describe('advice and wizard texts', () => {
  const advise = (language: 'pl' | 'en', ropa?: RopaInput) =>
    adviseProject({
      datamap,
      ropa: ropa ? parseRopa(ropa) : undefined,
      hasCi: true,
      hasDocuments: false,
      language,
    });
  const text = (a: { title: string; why: string; action: string } | undefined) =>
    `${a?.title} ${a?.why} ${a?.action}`;
  const ropa = ropaWith(activity({ recipients: ['Operator płatności', 'Hosting'] }));

  it('recipients: an agreement is for the one who processes on your behalf, not for every recipient', () => {
    const pl = text(advise('pl', ropa).find((a) => a.id === 'processors'));
    expect(pl).toContain('sprawdź, z kim potrzebujesz umowy powierzenia');
    expect(pl).toContain('odrębnym administratorem');
    expect(pl).not.toContain('musisz mieć umowę powierzenia');
    const en = text(advise('en', ropa).find((a) => a.id === 'processors'));
    expect(en).toContain('separate controller');
    expect(en).not.toContain('Every processor');
  });

  it('special categories: the DPIA is tied to a large scale', () => {
    const pl = text(advise('pl').find((a) => a.id === 'special'));
    expect(pl).toContain('Przy przetwarzaniu na dużą skalę potrzebna jest ocena skutków');
    expect(pl).toContain('art. 35 ust. 1');
    expect(pl).not.toContain('zwykle oceny skutków');
    expect(text(advise('en').find((a) => a.id === 'special'))).toContain(
      'Processing on a large scale needs a DPIA',
    );
  });

  it('procedures: written ones help to show, they are not demanded of everybody', () => {
    const pl = text(advise('pl').find((a) => a.id === 'noDocuments'));
    expect(pl).toContain('Spisane procedury pomagają to wykazać (art. 5 ust. 2 RODO)');
    expect(pl).not.toContain('Organ sprawdza');
    expect(text(advise('en').find((a) => a.id === 'noDocuments'))).toContain(
      'Written procedures help you show it',
    );
  });

  it('the exemption of Art. 30(5) speaks of persons, not of employees', () => {
    const why = (lang: 'pl' | 'en') => advise(lang).find((a) => a.id === 'noRopa')?.why ?? '';
    expect(why('pl')).toContain('zatrudniających mniej niż 250 osób');
    expect(why('pl')).not.toContain('pracowników');
    expect(why('en')).toContain('employing fewer than 250 people');
  });

  it('the wizard does not promise what a technical measure cannot', () => {
    const sec = (id: string, lang: 'pl' | 'en') => {
      const c = complianceCatalog(lang).security.find((s) => s.id === id);
      return c?.help ?? '';
    };
    expect(sec('password-hash', 'pl')).toBe('Po wycieku dużo trudniej odczytać hasła.');
    expect(sec('password-hash', 'pl')).not.toContain('nikt nie odczyta');
    expect(sec('password-hash', 'en')).not.toContain('nobody');
    expect(sec('encryption', 'pl')).toContain('o ile klucz jest bezpieczny');
  });

  it('the DPO is mandatory only in the cases of Art. 37(1), and no statistic is quoted', () => {
    const o = assessCompliance(
      parseCompanyProfile({ company: { name: 'S', email: 'a@b.c' }, activities: ['shop'] }),
      datamap,
      'pl',
    );
    const dpo = o.advice.find((a) => a.id === 'noDpo');
    expect(dpo?.action).toContain('art. 37 ust. 1 RODO');
    expect(dpo?.action).not.toContain('Większość małych firm');
    const hint = (lang: 'pl' | 'en') =>
      assessCompliance(parseCompanyProfile({}), datamap, lang).checklist.find(
        (c) => c.id === 'services',
      )?.hint;
    expect(hint('pl')).toContain(
      'umowy powierzenia z tymi, którzy przetwarzają je w Twoim imieniu',
    );
  });
});

describe("the record of processing is the controller's", () => {
  const md = (language: 'pl' | 'en') => {
    const r = parseRopa({ ...ropaWith(activity({})), language });
    return renderRopaMarkdown(buildRopa(r, datamap, { asOf: '2026-12-20' }));
  };

  it.each(['pl', 'en'] as const)(
    '%s: the draft is reviewed by the controller, not ordered to a DPO',
    (lang) => {
      const out = md(lang);
      if (lang === 'pl') {
        expect(out).toContain('pliku czynności, który prowadzi administrator');
        expect(out).toContain('w razie potrzeby z pomocą inspektora ochrony danych');
        expect(out).not.toContain('prowadzonego przez IOD');
        expect(out).not.toContain('wymaga weryfikacji przez inspektora');
      } else {
        expect(out).toContain('activity file kept by the controller');
        expect(out).not.toContain('DPO-maintained');
        expect(out).not.toContain('The DPO must review');
      }
    },
  );
});

describe('the role of a decision is not the DPO', () => {
  it('the example in the error names the shop owner', () => {
    expect(() => checkRole(undefined)).toThrow(/właściciel sklepu/);
    // A DPO who only checks the conformity of the information may be named, never as the one who decides.
    expect(() => checkRole(undefined)).toThrow(/IOD, gdy tylko sprawdza zgodność/);
  });

  it('a role stays free text: any role passes, an address still does not', () => {
    expect(checkRole('właściciel sklepu')).toBe('właściciel sklepu');
    expect(checkRole('IOD')).toBe('IOD');
    expect(() => checkRole('jan@sklep.test')).toThrow();
  });
});
