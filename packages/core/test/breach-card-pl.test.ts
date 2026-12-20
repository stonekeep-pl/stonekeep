import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  BREACH_CODES,
  BREACH_LABELS_PL,
  BREACH_LABEL_KEYS,
  applyBreachEntry,
  assessBreachCard,
  breachEntryTemplatePl,
  createBreachCard,
  parseBreachEntryFile,
  recordBreachDecision,
  renderBreachCardPl,
  renderBreachMarkdown,
  summarizeBreach,
  updateBreachFacts,
  withBreachAwareness,
  type BreachCard,
  type BreachFactsInput,
  type BreachTableImpact,
} from '../src/index.js';

const NOW = new Date('2026-10-24T12:00:00Z');
const META = { at: '2026-10-23T17:00:00Z', role: 'kierownik IT', reason: 'pierwsze ustalenia' };

const card = (facts: Partial<BreachFactsInput> = {}): BreachCard =>
  createBreachCard({
    ...META,
    id: 'INC-2026-01',
    facts: {
      role: 'controller',
      detectedAt: '2026-10-23T14:00:00Z',
      controllerAwareAt: '2026-10-23T18:20:00+02:00',
      confidentiality: 'yes',
      integrity: 'no',
      availability: 'no',
      encrypted: 'no',
      recipients: 'public',
      alreadyPublic: 'no',
      reversible: 'no',
      vulnerablePeople: 'no',
      possibleHarm: ['identity_theft_or_fraud'],
      harmSeverity: 'serious',
      dataCategories: ['government_id'],
      records: 12_480,
      people: { min: 900, max: 1100, certain: false },
      establishedInPoland: 'yes',
      crossBorder: 'no',
      ...facts,
    },
  });
const render = (c: BreachCard, now = NOW) => renderBreachCardPl(c, assessBreachCard(c, now));

describe('Polish decision card', () => {
  it('says what the program does with weekends, not what the law does for sure', () => {
    const md = render(card());
    expect(md).toContain('nie wydłużają tego wyliczenia');
    expect(md).toContain('Program liczy ostrożnie, od minuty stwierdzenia.');
    expect(md).not.toContain('nie wydłużają terminu');
  });

  it('shows two separate assessments with reasons and leaves the decision to a person', () => {
    const md = render(card());
    const a = md.indexOf('## 4. Ocena A: zgłoszenie do organu nadzorczego (art. 33 RODO)');
    const b = md.indexOf('## 5. Ocena B: zawiadomienie osób (art. 34 RODO)');
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(md).toContain('- dane opublikowano');
    expect(md.match(/\*\*Decyzja administratora:\*\* jeszcze nie zapisana/g)).toHaveLength(2);
    expect(md).toContain('Stonekeep niczego nie wysyła');
    expect(md).toContain('decyduje administrator, inspektor ochrony danych');
    expect(md).not.toMatch(/Należy zgłosić|musisz zgłosić|undefined|\[object/i);
  });

  it('prints the end of the 72 hours in Polish time with UTC, across the clock change', () => {
    const md = render(card());
    expect(md).toContain('2026-10-26 17:20 Europe/Warsaw (UTC+01:00), 2026-10-26 16:20 UTC');
    expect(md).toContain('jeśli zgłoszenie jest wymagane');
    expect(md).toContain('Zostało 52 godz. 20 min');
  });

  it('keeps records and people apart', () => {
    const md = render(card());
    expect(md).toContain('| Przybliżona liczba rekordów (wpisów) | 12480 |');
    expect(md).toContain('| Przybliżona liczba osób | od 900 do 1100 (szacunek) |');
  });

  it('shows no deadline before the breach is established', () => {
    const md = render(card({ controllerAwareAt: null }));
    expect(md).toContain('Termin 72 godzin nie jest liczony');
    expect(md).toContain('Trwa wstępne ustalanie. Od wykrycia zdarzenia minęło 22 godz. 0 min');
    expect(md).not.toContain('Zostało');
  });

  it('asks for the reasons of the delay after 72 hours', () => {
    const md = render(card(), new Date('2026-10-27T16:20:00Z'));
    expect(md).toContain('Termin minął 24 godz. 0 min temu');
    expect(md).toContain('dołącz wyjaśnienie przyczyn opóźnienia (administrator; art. 33 ust. 1');
    expect(md).toContain('Przyczyny opóźnienia nie są jeszcze zapisane');
  });

  it('sends a processor to the controller', () => {
    const md = render(card({ role: 'processor' }));
    expect(md).toContain('Termin 72 godzin dotyczy administratora, nie podmiotu przetwarzającego');
    expect(md).toContain('Zawiadom bez zbędnej zwłoki każdego administratora');
    expect(md).not.toContain('Zostało');
  });

  it('always lists the record, also when notification is probably not needed', () => {
    const md = render(card({ encrypted: 'yes', keyCompromised: 'no', recipients: 'unidentified' }));
    expect(md).toContain('ryzyko jest mało prawdopodobne. Wymaga to potwierdzenia');
    expect(md).toContain('Wpisz naruszenie do ewidencji');
    expect(md).toContain('zgłoszenie wstępne i uzupełniaj je bez zbędnej zwłoki');
  });

  it('shows the recorded decision, the history and a decision that needs another look', () => {
    const decided = recordBreachDecision(card(), {
      subject: 'authority',
      outcome: 'notify_preliminary',
      role: 'zarząd',
      decidedAt: '2026-10-23T18:00:00Z',
      justification: 'zakres | w trakcie\nustalania <b>',
    });
    const changed = updateBreachFacts(
      decided,
      { people: { min: 950, max: 950, certain: true } },
      { at: '2026-10-24T08:00:00Z', role: 'kierownik IT', reason: 'policzono osoby' },
    );
    const md = render(changed);
    expect(md).toContain('**Decyzja administratora:** złożyć zgłoszenie wstępne');
    expect(md).toContain('- Uzasadnienie: zakres \\| w trakcie ustalania \\<b\\>');
    expect(md).toContain('Sprawdź, czy decyzja jest nadal aktualna');
    expect(md).toContain(
      'Przybliżona liczba osób: od 900 do 1100 (szacunek) → 950 (sprawdzone) | policzono osoby |',
    );
  });

  it('says that facts changed although the old decision was entered again', () => {
    const decision = {
      subject: 'authority' as const,
      outcome: 'do_not_notify' as const,
      role: 'zarząd',
      decidedAt: '2026-10-23T18:00:00Z',
      justification: 'dane zaszyfrowane',
    };
    const first = recordBreachDecision(card({ encrypted: 'yes', keyCompromised: 'no' }), decision);
    const changed = updateBreachFacts(
      first,
      { keyCompromised: 'yes' },
      { at: '2026-10-24T08:00:00Z', role: 'kierownik IT', reason: 'klucz w logach' },
    );
    const again = recordBreachDecision(changed, {
      ...decision,
      role: 'prezes',
      at: '2026-10-24T09:00:00Z',
    });
    expect(render(again)).toContain('Po tej decyzji zmieniły się fakty');
  });

  it('words the warning exactly when facts and a new decision came in one entry', () => {
    const at = NOW.toISOString();
    const meta = { at, role: 'kierownik IT', reason: 'ustalenia' };
    const together = recordBreachDecision(updateBreachFacts(card(), { reversible: 'yes' }, meta), {
      subject: 'authority',
      outcome: 'notify',
      role: 'zarząd',
      decidedAt: '2026-10-24T10:00:00Z',
      justification: 'ryzyko',
      at,
    });
    const md = render(together);
    expect(md).toContain('Decyzję wpisano razem z faktami');
    expect(md).not.toContain('Po tej decyzji zmieniły się fakty');
  });

  it('does not ask for reasons of a delay after a decision not to notify', () => {
    const decided = recordBreachDecision(card({ encrypted: 'yes', keyCompromised: 'no' }), {
      subject: 'authority',
      outcome: 'do_not_notify',
      role: 'zarząd',
      decidedAt: '2026-10-23T18:00:00Z',
      justification: 'dane zaszyfrowane',
    });
    const md = render(decided, new Date('2026-12-01T12:00:00Z'));
    expect(md).toContain('Zapisano decyzję, że zgłoszenie nie jest wymagane');
    expect(md).not.toMatch(/opóźnieni/);
  });

  it('marks whose decision a processor card shows', () => {
    const processor = card({ role: 'processor' });
    expect(render(processor)).toContain('Podmiot przetwarzający jej nie podejmuje');
    expect(render(processor)).not.toContain('Podpis:');
    const relayed = recordBreachDecision(processor, {
      subject: 'authority',
      outcome: 'notify',
      role: 'zarząd administratora',
      decidedAt: '2026-10-23T18:00:00Z',
      justification: 'pismo od administratora',
      relayedFromController: true,
    });
    expect(render(relayed)).toContain(
      '**Decyzja administratora (przekazana podmiotowi przetwarzającemu):**',
    );
    // Recorded on a controller's card whose role was corrected later.
    const own = recordBreachDecision(card(), {
      subject: 'authority',
      outcome: 'notify',
      role: 'zarząd',
      decidedAt: '2026-10-23T18:00:00Z',
      justification: 'ryzyko',
    });
    const corrected = updateBreachFacts(
      own,
      { role: 'processor' },
      {
        at: '2026-10-24T08:00:00Z',
        role: 'kierownik IT',
        reason: 'korekta roli',
        confirmDeadlineChange: true,
      },
    );
    expect(render(corrected)).toContain('Nie potwierdzono, że tę decyzję podjął administrator');
  });

  it('explains contradicting facts in Polish', () => {
    const md = render(card({ recipients: 'nobody' }));
    expect(md).toContain('że nikt nie uzyskał danych. Popraw jedno z tych pól');
    expect(md.match(/wprowadzone fakty są sprzeczne/g)).toHaveLength(2);
  });

  it('names the authority only for a purely Polish case', () => {
    expect(render(card())).toContain('**Organ:** Prezes Urzędu Ochrony Danych Osobowych');
    expect(render(card({ crossBorder: 'unknown' }))).toContain('**Organ:** do ustalenia');
  });

  it('has a label for every code', () => {
    expect(Object.keys(BREACH_LABELS_PL).sort()).toEqual([...BREACH_LABEL_KEYS].sort());
  });
});

describe('entry file template', () => {
  it('lists every fact once and fills in nothing', () => {
    const template = parseYaml(breachEntryTemplatePl()) as { facts: Record<string, unknown> };
    expect(Object.keys(template.facts).sort()).toEqual([...BREACH_CODES.fact].sort());
    expect(new Set(Object.values(template.facts).map((v) => JSON.stringify(v)))).toEqual(
      new Set(['null', '"unknown"', '[]']),
    );
  });

  it('becomes a card once the four required fields are filled', () => {
    const filled = breachEntryTemplatePl()
      .replace('\nid:\n', '\nid: INC-1\n')
      .replace('\nrole:\n', '\nrole: kierownik IT\n')
      .replace('\nreason:\n', '\nreason: pierwsze ustalenia\n')
      .replace('\n  role:\n', '\n  role: controller\n')
      .replace('\n  detectedAt:\n', '\n  detectedAt: 2026-10-23T16:00\n');
    const created = applyBreachEntry(null, parseBreachEntryFile(filled), { at: NOW });
    const a = assessBreachCard(created, NOW);
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.deadline.at).toBeNull();
  });
});

describe('breach report wording', () => {
  const table = (changes: Partial<BreachTableImpact>): BreachTableImpact => ({
    table: 'klienci',
    rows: 10,
    linked: true,
    subjects: 4,
    columns: [
      { column: 'nazwisko', category: 'identity' },
      { column: 'nip', category: 'government_id' },
      { column: 'adres', category: 'location' },
    ],
    ...changes,
  });
  const impact = (tables: BreachTableImpact[], awareAt: Date | null = null) =>
    summarizeBreach({ subjectTable: 'klienci', tables, linkedSubjects: 4, awareAt });

  it.each(['pl', 'en'] as const)('treats categories as a signal, not a duty (%s)', (language) => {
    const i = impact([table({})]);
    expect(i.risk).toBe('high');
    const md = renderBreachMarkdown(i, { language });
    expect(md).toMatch(language === 'pl' ? /To podpowiedź, a nie ocena/ : /not an assessment/);
    expect(md).toMatch(language === 'pl' ? /decyduje administrator/ : /The controller decides/);
    expect(md).not.toMatch(/Należy zgłosić|IOD musi|must verify the scope and decide/);
  });

  it('calls the risk unknown, not low, when no personal data columns were found', () => {
    const i = impact([table({ columns: [] })]);
    expect(i.risk).toBe('unknown');
    expect(renderBreachMarkdown(i, { language: 'pl' })).toContain('Poziom ryzyka nieustalony');
  });

  it.each(['pl', 'en'] as const)(
    'explains a stored report with the old low risk (%s)',
    (language) => {
      const stored = {
        ...impact([table({ columns: [] })]),
        risk: 'low',
      } as unknown as Parameters<typeof renderBreachMarkdown>[0];
      const md = renderBreachMarkdown(stored, { language });
      expect(md).toContain(
        language === 'pl' ? 'Poziom ryzyka nieustalony' : 'Risk level not established',
      );
      expect(md).not.toContain('undefined');
    },
  );

  it('warns next to the number of people about tables with no detected columns', () => {
    const notes = table({ table: 'notatki', rows: 7, linked: false, subjects: null, columns: [] });
    const md = renderBreachMarkdown(impact([table({}), notes]), { language: 'pl' });
    const people = md.indexOf('Przybliżona liczba osób');
    const warning = md.indexOf('nie wykryto kolumn z danymi osobowymi w tabelach: `notatki`');
    expect(warning).toBeGreaterThan(people);
    expect(warning).toBeLessThan(md.indexOf('### Sygnał ryzyka'));
    expect(md).toContain('liczba osób może być zaniżona');
    expect(renderBreachMarkdown(impact([table({})]), { language: 'pl' })).not.toContain(
      'Sprawdź ręcznie',
    );
  });

  it('does not invent the time of becoming aware', () => {
    const i = impact([table({})]);
    expect(i).toMatchObject({ awareAt: null, discoveredAt: null, notifyBy: null });
    expect(renderBreachMarkdown(i, { language: 'pl' })).toContain('nie wyliczono');
    expect(renderBreachMarkdown(i)).toContain('not calculated');

    const known = withBreachAwareness(i, new Date('2026-10-23T16:20:00Z'));
    expect(known.notifyBy).toBe('2026-10-26T16:20:00.000Z');
    expect(renderBreachMarkdown(known, { language: 'pl' })).toContain(
      '2026-10-26 17:20 Europe/Warsaw (UTC+01:00), 2026-10-26 16:20 UTC',
    );
    expect(withBreachAwareness(known, null)).toEqual(i);
  });

  it('names rows with no known person separately from people', () => {
    const i = impact([
      table({ orphanRows: 3 }),
      table({ table: 'newsletter', rows: 2, linked: false, subjects: null }),
    ]);
    expect(i.subjects).toEqual({ linked: 4, unlinkedRows: 5, min: 4, max: 9 });
    const md = renderBreachMarkdown(i, { language: 'pl' });
    expect(md).toContain('**Liczba rekordów:** 12');
    expect(md).toContain('osób, których dane dotyczą:** od 4 do 9');
    expect(md).toContain('Rekordy bez ustalonej osoby (każdy może dotyczyć kolejnej osoby):** 5');
    expect(md).toContain('4 (rekordy bez ustalonej osoby: 3)');
    expect(md).toContain('TODO: potwierdź, których z nich dotyczy naruszenie');
  });
});
