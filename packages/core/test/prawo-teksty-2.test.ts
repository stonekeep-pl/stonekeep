// Second pass of the review of legal statements (PRAWO-2): who the paragraph on marketing is for, no note to the
// owner inside a text for customers, and what one known transfer must not hide.
import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_PRESETS,
  SERVICE_PRESETS,
  generateDocumentPack,
  parseCompanyProfile,
  parseRopa,
  profileToRopa,
  type DataMap,
  type RopaInput,
} from '../src/index.js';
import { servesMarketing } from '../src/documents.js';

const datamap: DataMap = { version: 1, fields: [] };

const activity = (over: Record<string, unknown>) => ({
  id: 'a',
  name: 'Czynność',
  purposes: ['Obsługa'],
  legalBasis: ['contract'],
  dataSubjects: ['Klienci'],
  entities: [],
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
const clauseOf = (ropa: RopaInput) =>
  generateDocumentPack({ ropa: parseRopa(ropa), datamap, asOf: '2026-12-20' }).find(
    (f) => f.path === 'klauzula-informacyjna.md',
  )?.content ?? '';

const PARAGRAPH = 'Sprzeciw wobec marketingu';
const QUESTION = 'czy używasz tych danych także do marketingu bezpośredniego';

describe('who gets the paragraph on marketing', () => {
  it('a complaint is not an advertisement: "obsługa reklamacji" has no paragraph', () => {
    const c = clauseOf(
      ropaWith(activity({ purposes: ['Obsługa reklamacji i zwrotów'], legalBasis: ['contract'] })),
    );
    expect(c).not.toContain(PARAGRAPH);
    expect(servesMarketing({ name: 'Sklep', purposes: ['Obsługa reklamacji i zwrotów'] })).toBe(
      false,
    );
  });

  it('a commercial company or contract is not marketing either', () => {
    expect(servesMarketing({ name: 'Spółka handlowa', purposes: ['Umowa handlowa'] })).toBe(false);
  });

  it.each([
    'Wysyłanie ofert klientom',
    'Informacje handlowe',
    'Nowości i rabaty dla klientów',
    'Przypomnienie o porzuconym koszyku',
    'Rekomendacje produktów',
    'Program lojalnościowy',
    'Kampanie SMS',
    'Mailing do klientów',
    'Akcje promocyjne',
    'Reklama produktów',
    'Marketing bezpośredni',
    'Newsletter',
    'Loyalty programme',
    'Discount codes',
    'Abandoned cart reminders',
  ])('%s gets the paragraph', (purpose) => {
    expect(servesMarketing({ name: 'X', purposes: [purpose] })).toBe(true);
    const c = clauseOf(
      ropaWith(activity({ purposes: [purpose], legalBasis: ['legitimate_interests'] })),
    );
    expect(c).toContain(`**${PARAGRAPH}.**`);
    expect(c).not.toContain(QUESTION);
  });

  it('where no word matched and the basis is a legitimate interest or consent, the shop is asked', () => {
    for (const basis of ['legitimate_interests', 'consent']) {
      const c = clauseOf(ropaWith(activity({ purposes: ['Badanie opinii'], legalBasis: [basis] })));
      expect(c).toContain(`[UZUPEŁNIJ: ${QUESTION}`);
      expect(c).not.toContain(`**${PARAGRAPH}.**`);
    }
  });

  it('a contract or a statute alone raises no question about marketing', () => {
    for (const basis of ['contract', 'legal_obligation']) {
      const c = clauseOf(
        ropaWith(activity({ purposes: ['Realizacja zamówień'], legalBasis: [basis] })),
      );
      expect(c).not.toContain(QUESTION);
      expect(c).not.toContain(PARAGRAPH);
    }
  });

  it('on consent the way out by withdrawing is said as well', () => {
    const consent = clauseOf(
      ropaWith(activity({ purposes: ['Newsletter'], legalBasis: ['consent'] })),
    );
    expect(consent).toContain('możesz ją też po prostu wycofać');
    const interest = clauseOf(
      ropaWith(activity({ purposes: ['Newsletter'], legalBasis: ['legitimate_interests'] })),
    );
    expect(interest).not.toContain('po prostu wycofać');
  });

  it('the shop preset (with its complaints) has no paragraph and no question', () => {
    const ropa = profileToRopa(
      parseCompanyProfile({ company: { name: 'S', email: 'a@b.pl' }, activities: ['shop'] }),
      datamap,
    );
    const c = generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' }).find(
      (f) => f.path === 'klauzula-informacyjna.md',
    )?.content;
    // contract + legitimate interest for the claims: asked, because no word says marketing.
    expect(c).not.toContain(`**${PARAGRAPH}.**`);
    expect(c).toContain(`[UZUPEŁNIJ: ${QUESTION}`);
  });
});

describe('no note to the owner stands in a text for customers', () => {
  /** What is left of a clause when every `[UZUPEŁNIJ: ...]` is taken out. */
  const outsideBlanks = (s: string) => s.replace(/\[UZUPEŁNIJ:[^\]]*\]/g, '');
  const NOTE =
    /potwierdź|sprawdź|sugerujemy|wybierz|uzupełnij|typowe ustawienie|sprawdź umowę|certyfikacj/i;

  it('over ALL presets: a finished clause holds no imperative to the owner outside [UZUPEŁNIJ]', () => {
    const activities = ACTIVITY_PRESETS.map((a) => a.id);
    const services = SERVICE_PRESETS.map((s) => s.id);
    const ropa = profileToRopa(
      parseCompanyProfile({ company: { name: 'S', email: 'a@b.pl' }, activities, services }),
      datamap,
    );
    const files = generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' });
    const clause = files.find((f) => f.path === 'klauzula-informacyjna.md')?.content ?? '';
    // The whole clause, the introduction too: the page for the owner is a blank to take away.
    const sections = clause;
    expect(clause).toContain('[UZUPEŁNIJ: to wskazówka dla Ciebie, usuń ją przed publikacją.');
    expect(sections).toContain('Okres przechowywania');
    const text = outsideBlanks(sections);
    expect(text.match(NOTE)).toBeNull();
    // and the blanks are really there
    expect(sections).toContain('[UZUPEŁNIJ:');
  });

  it('each preset on its own', () => {
    for (const p of ACTIVITY_PRESETS) {
      const ropa = profileToRopa(
        parseCompanyProfile({
          company: { name: 'S', email: 'a@b.pl' },
          activities: [p.id],
          services: SERVICE_PRESETS.map((s) => s.id),
        }),
        datamap,
      );
      const c =
        generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' }).find(
          (f) => f.path === 'klauzula-informacyjna.md',
        )?.content ?? '';
      expect(outsideBlanks(c).match(NOTE), p.id).toBeNull();
    }
  });

  it('the letters to a customer hold no note to the owner outside [UZUPEŁNIJ] either', () => {
    const ropa = profileToRopa(
      parseCompanyProfile({
        company: { name: 'S', email: 'a@b.pl' },
        activities: ACTIVITY_PRESETS.map((a) => a.id),
        services: SERVICE_PRESETS.map((s) => s.id),
      }),
      datamap,
    );
    const files = generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' });
    const letters = files.filter((f) => f.path.startsWith('odpowiedzi/'));
    expect(letters.length).toBeGreaterThanOrEqual(3);
    for (const f of letters) {
      expect(outsideBlanks(f.content).match(NOTE), f.path).toBeNull();
    }
    // the check is real: the access letter does hold its instruction, but inside a blank
    const access = letters.find((f) => f.path === 'odpowiedzi/dostep-do-danych.md')?.content ?? '';
    expect(access).toContain('[UZUPEŁNIJ: konkretne nazwy;');
    expect(outsideBlanks(access)).not.toContain('konkretne nazwy');
    // the procedures are written to the owner by nature: only the instruction to the owner about the letters is checked
    const proc = files.find((f) => f.path === 'procedura-wnioskow.md')?.content ?? '';
    expect(proc).toBeTruthy();
    expect(proc).not.toContain('Potwierdź to dla swojej firmy');
    expect(proc).not.toContain('TODO');
  });

  it('the periods of shop, accounts, contact and analytics are blanks to fill', () => {
    const by = (id: string) => ACTIVITY_PRESETS.find((p) => p.id === id)?.retention ?? '';
    expect(by('shop')).toContain('[UZUPEŁNIJ: ile lat');
    expect(by('accounts')).toContain('[UZUPEŁNIJ: ile lat');
    expect(by('contact')).toContain('[UZUPEŁNIJ: ile miesięcy');
    expect(by('analytics')).toMatch(/^\[UZUPEŁNIJ: ile miesięcy/);
    expect(by('contact')).not.toContain('sugerujemy usunięcie');
    expect(by('analytics')).not.toContain('typowe ustawienie');
    // what is fixed by statute stays a plain sentence
    expect(by('invoices')).toContain('przepisami podatkowymi');
  });

  it('the safeguard of a transfer to the USA is a choice for the owner', () => {
    for (const id of ['cloud-us', 'analytics']) {
      const s = SERVICE_PRESETS.find((x) => x.id === id)?.transfer?.safeguard ?? '';
      expect(s).toMatch(/^TODO: sprawdź u dostawcy i wybierz:/);
      expect(s).toContain('standardowe klauzule umowne');
    }
  });
});

describe('what one known transfer must not hide', () => {
  const profile = (services: string[]) =>
    profileToRopa(
      parseCompanyProfile({
        company: { name: 'S', email: 'a@b.pl' },
        activities: ['newsletter'],
        services,
      }),
      datamap,
    );
  const clause = (services: string[]) => {
    const c = generateDocumentPack({ ropa: profile(services), datamap, asOf: '2026-12-20' }).find(
      (f) => f.path === 'klauzula-informacyjna.md',
    )?.content;
    return c ?? '';
  };

  it('a known transfer is followed by the question about the other providers', () => {
    const c = clause(['cloud-us']);
    expect(c).toContain('USA (zabezpieczenie: [UZUPEŁNIJ: sprawdź u dostawcy i wybierz:');
    expect(c).toContain('[UZUPEŁNIJ: sprawdź też pozostałych odbiorców i ich podwykonawców]');
  });

  it('no transfer known: the single blank offering "we do not transfer", without the follow-up', () => {
    const c = clause(['hosting-eu']);
    expect(c).toContain('[UZUPEŁNIJ: sprawdź u każdego dostawcy i wybierz:');
    expect(c).not.toContain('sprawdź też pozostałych odbiorców');
  });

  it('a provider outside the EEA: the country and the choice are blanks', () => {
    const c = clause(['mailing-non-eea']);
    expect(c).toContain('[UZUPEŁNIJ: państwo siedziby dostawcy (np. USA)]');
    expect(c).toContain('[UZUPEŁNIJ: wybierz jedno: decyzja Komisji Europejskiej');
    expect(c).not.toContain('jeśli dostawca jest na liście');
  });

  it('the old answer "mailing" is ignored once a new one is saved beside it', () => {
    const t = profile(['mailing', 'mailing-eea'])?.activities[0]?.transfers;
    expect(t).toEqual([]);
    const both = profile(['mailing', 'mailing-non-eea'])?.activities[0]?.transfers ?? [];
    expect(both).toHaveLength(1);
    expect(both[0]?.country).toMatch(/^TODO: państwo siedziby/);
  });

  it('the old answer on its own asks the same single question as an empty list', () => {
    const c = clause(['mailing']);
    expect(c).toContain('[UZUPEŁNIJ: sprawdź u każdego dostawcy i wybierz:');
    expect(c).not.toContain('(zabezpieczenie:');
  });

  it('the old answer beside a known cloud transfer does not print a country to fill in', () => {
    const c = clause(['mailing', 'cloud-us']);
    expect(c).toContain('USA (zabezpieczenie:');
    expect(c).not.toContain('czy dostawca przekazuje dane poza EOG');
    expect(c).toContain('sprawdź też pozostałych odbiorców');
  });
});

describe('the list of agreements', () => {
  const list = () => {
    const ropa = profileToRopa(
      parseCompanyProfile({
        company: { name: 'S', email: 'a@b.pl' },
        activities: ['shop', 'invoices'],
        services: ['hosting-eu', 'payments', 'courier', 'accounting'],
      }),
      datamap,
    );
    return (
      generateDocumentPack({ ropa, datamap, asOf: '2026-12-20' }).find(
        (f) => f.path === 'umowa-powierzenia-checklista.md',
      )?.content ?? ''
    );
  };

  it('first the role of each recipient, and the agreement only with the one who processes for you', () => {
    const c = list();
    expect(c).toContain('Najpierw ustal rolę każdego z nich');
    expect(c).not.toContain('Odbiorcy z Twojego rejestru do sprawdzenia');
    expect(c).toContain(
      '- [ ] Dostawca hostingu (podmiot przetwarzający): sprawdź umowę powierzenia',
    );
    expect(c).toContain('- [ ] Operator płatności: sprawdź rolę w regulaminie lub umowie');
    expect(c).toContain('- [ ] Firma kurierska: sprawdź rolę w regulaminie lub umowie');
  });
});

describe('the table of special categories', () => {
  it('names the tables, then what they need: not a list of laws', () => {
    const dm: DataMap = {
      version: 1,
      fields: [
        {
          id: 'pacjenci.diagnoza',
          entity: 'pacjenci',
          field: 'diagnoza',
          category: 'health',
          rule: 'test',
          confidence: 0.9,
          source: 'sql',
          location: { file: 's.sql', line: 1 },
        },
      ],
    };
    const c =
      generateDocumentPack({
        ropa: parseRopa(ropaWith(activity({ entities: ['pacjenci'] }))),
        datamap: dm,
        asOf: '2026-12-20',
      }).find((f) => f.path === 'okresy-przechowywania.md')?.content ?? '';
    expect(c).toContain(
      'Tabele z danymi szczególnych kategorii: `pacjenci`. Wymagają przesłanki z art. 9 ust. 2 RODO',
    );
    expect(c).not.toContain('które Cię dotyczą: `pacjenci`');
  });
});

describe('health data given on explicit consent (Art. 13(2)(c) with Art. 9(2)(a) GDPR)', () => {
  const WITHDRAW =
    'cofnięcia w dowolnym momencie zgody na przetwarzanie danych szczególnych kategorii';
  const explicit = { specialCategoryConditions: ['explicit_consent'] };
  const health = clauseOf(ropaWith(activity({ legalBasis: ['contract'], ...explicit })));
  const plain = clauseOf(ropaWith(activity({ legalBasis: ['contract'] })));

  it('names the right to withdraw this consent, and portability', () => {
    expect(health).toContain(WITHDRAW);
    expect(health).toContain('art. 7 ust. 3 RODO');
    expect(health).toContain('przenoszenia danych (art. 20 RODO)');
  });

  it('asks what is obligatory and what is given on consent, instead of one sentence', () => {
    expect(health).toMatch(/\*\*Czy musisz podać dane:\*\* \[UZUPEŁNIJ: które dane są wymagane/);
    expect(health).not.toContain(
      'Dane potrzebne do zawarcia i wykonania umowy podajesz dobrowolnie',
    );
  });

  it('says it once when consent is also the basis, and never without explicit consent', () => {
    const both = clauseOf(ropaWith(activity({ legalBasis: ['consent'], ...explicit })));
    expect(both.split(WITHDRAW).length - 1).toBe(1);
    expect(both).not.toContain('cofnięcia zgody w dowolnym momencie');
    expect(plain).not.toContain(WITHDRAW);
    expect(plain).toContain('Dane potrzebne do zawarcia i wykonania umowy');
  });
});

describe('copy of the safeguards of a transfer (Art. 13(1)(f) GDPR)', () => {
  const COPY = 'kopię zabezpieczeń możesz uzyskać';
  const withTransfer = (safeguard: string) =>
    clauseOf(
      ropaWith(
        activity({
          transfers: [{ country: 'USA', safeguard }],
        }),
      ),
    );

  it('is promised where standard clauses were chosen', () => {
    expect(withTransfer('standardowe klauzule umowne')).toContain(`; ${COPY}`);
  });

  it('is not promised where a decision of the Commission stands behind the transfer', () => {
    expect(withTransfer('decyzja Komisji Europejskiej (Data Privacy Framework)')).not.toContain(
      COPY,
    );
  });

  it('stands only inside the blank while the owner has not chosen', () => {
    const c = withTransfer(
      'TODO: wybierz jedno: decyzja Komisji Europejskiej albo standardowe klauzule umowne',
    );
    expect(c).toContain(COPY);
    expect(c.replace(/\[UZUPEŁNIJ:[^\]]*\]/g, '')).not.toContain(COPY);
  });
});

describe('both rules together: a basis nobody has named, and health data on explicit consent', () => {
  it('asks for the basis and concludes no right from it', () => {
    const c = clauseOf(ropaWith(activity({ legalBasis: ['TODO'] })));
    expect(c).toContain('[UZUPEŁNIJ: podstawa prawna z art. 6 ust. 1 RODO]');
    expect(c).toContain('[UZUPEŁNIJ: prawa, które zależą od podstawy prawnej');
    expect(c).not.toContain('przenoszenia danych (art. 20 RODO)');
    expect(c).not.toContain('art. 21 RODO');
    expect(c).not.toContain('art. 7 ust. 3 RODO');
  });

  it('with explicit consent the rights that Art. 9(2)(a) itself brings stand, the rest stays a blank', () => {
    const c = clauseOf(
      ropaWith(activity({ legalBasis: ['TODO'], specialCategoryConditions: ['explicit_consent'] })),
    );
    expect(c).toContain('[UZUPEŁNIJ: podstawa prawna z art. 6 ust. 1 RODO]');
    expect(c).toContain(
      'cofnięcia w dowolnym momencie zgody na przetwarzanie danych szczególnych kategorii',
    );
    expect(c).toContain('przenoszenia danych (art. 20 RODO)');
    expect(c).toContain('[UZUPEŁNIJ: prawa, które zależą od podstawy prawnej');
    expect(c).not.toContain('art. 21 RODO');
  });
});
