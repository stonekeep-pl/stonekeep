import { describe, expect, it } from 'vitest';
import {
  DSAR_TEMPLATES,
  DsarTemplateError,
  renderDsarTemplate,
  type DsarTemplateId,
  type DsarVariables,
} from '../src/dsar/templates-pl.js';

const FULL: DsarVariables = {
  controllerName: 'Przykładowa Spółka z o.o.',
  contact: 'rodo@example.test',
  placeAndDate: 'Kraków, 2 marca 2026',
  signature: 'Jan Żółć, inspektor',
  requestDate: '12 lutego 2026',
  requestSubject: 'dostęp do danych',
  deadline: '12 marca 2026',
  extendedDeadline: '12 maja 2026',
  extensionReason: 'złożony charakter wniosku',
  extensionSentWithinFirstMonth: true,
  identityDoubts: 'wniosek przyszedł z innego adresu e-mail niż konto',
  identityInfoRequested: ['potwierdzenie z adresu e-mail konta'],
  scopeQuestions: ['Którego okresu dotyczy wniosek?'],
  copyDescription: 'plik w formacie CSV',
  purposes: 'obsługa zamówień',
  categories: 'dane kontaktowe',
  recipients: 'biuro rachunkowe',
  retention: 'do wygaśnięcia roszczeń',
  source: 'dane zebraliśmy od osoby',
  thirdCountryTransfersApply: true,
  thirdCountryTransfers: 'Stany Zjednoczone',
  transferSafeguards: 'standardowe klauzule umowne',
  automatedDecisionsApply: true,
  automatedLogic: 'ocena ryzyka płatności, wpływ na wybór metod płatności',
  erased: ['konto użytkownika'],
  retained: [{ what: 'faktury', basis: 'obowiązek podatkowy podany przez osobę odpowiedzialną' }],
  providerPending: ['kopia w systemie mailingowym'],
  refusalType: 'partial',
  fulfilledPart: 'dostęp',
  refusedPart: 'usunięcie faktur',
  refusalReason: 'obowiązek przechowywania dokumentów',
  refusalLegalBasis: 'art. 17 ust. 3 lit. b RODO',
  recipientName: 'Dostawca Poczty',
  recipientAction: 'erasure',
  recordIdentifier: 'adres e-mail osoby',
  dataDescription: 'adres e-mail i imię',
  completedSummary: 'dane usunięto lub odłączono',
  notCarriedOutReason: 'provider_refused',
  notCarriedOutWhat: 'usunięcie danych u dostawcy',
  nextSteps: 'ponowimy prośbę do dostawcy i napiszemy o wyniku',
  doneSoFar: ['usunięto konto'],
  inProgress: ['usunięcie kopii u dostawcy'],
  promised: '2026-04-10',
  statesRemedies: true,
  requestClosable: true,
};

const ids = DSAR_TEMPLATES.map((t) => t.id);

describe('dsar templates (pl)', () => {
  it('lists eleven templates', () => {
    expect(ids).toHaveLength(11);
  });

  it.each(ids)('%s renders with all variables and nothing missing', (id) => {
    const { text, missing } = renderDsarTemplate(id, FULL);
    expect(missing).toEqual([]);
    expect(text).not.toContain('DO UZUPEŁNIENIA');
    expect(text).toContain('Dzień dobry');
  });

  it.each(ids)('%s is deterministic', (id) => {
    expect(renderDsarTemplate(id, FULL)).toEqual(renderDsarTemplate(id, FULL));
  });

  it('shows missing variables visibly and lists them', () => {
    const { text, missing } = renderDsarTemplate('acknowledgement', {});
    expect(text).toContain('[DO UZUPEŁNIENIA: termin odpowiedzi zatwierdzony');
    expect(missing).toContain('deadline');
    expect(missing).toContain('requestDate');
    expect(new Set(missing).size).toBe(missing.length);
  });

  it('treats blank values as missing', () => {
    const { missing } = renderDsarTemplate('acknowledgement', { ...FULL, deadline: '  \n ' });
    expect(missing).toEqual(['deadline']);
  });

  it.each(ids)('%s contains no forbidden phrases', (id) => {
    const { text } = renderDsarTemplate(id, FULL);
    for (const bad of [/30 dni/i, /trzydzie/i, /gwarantuj/i, /\bw ciągu miesiąca/i]) {
      expect(text).not.toMatch(bad);
    }
    expect(text).not.toMatch(/tabela|_id\b|select |uuid/i);
  });

  it('does not invent deadlines: only approved variables appear', () => {
    const { text } = renderDsarTemplate('acknowledgement', {
      ...FULL,
      deadline: '5 kwietnia 2026',
    });
    expect(text).toContain('5 kwietnia 2026');
    expect(renderDsarTemplate('acknowledgement', {}).text).not.toMatch(
      /\d{1,2} (stycznia|lutego|marca)/,
    );
  });

  describe('completion claims', () => {
    it('refuses the closing letter without requestClosable', () => {
      expect(() => renderDsarTemplate('closing', { ...FULL, requestClosable: false })).toThrow(
        DsarTemplateError,
      );
      try {
        renderDsarTemplate('closing', { ...FULL, requestClosable: undefined });
      } catch (e) {
        expect((e as DsarTemplateError).code).toBe('not_closable');
      }
    });

    it('refuses an erasure answer that says all is done without requestClosable', () => {
      const v = { ...FULL, retained: [], providerPending: [], requestClosable: undefined };
      expect(() => renderDsarTemplate('erasure-answer', v)).toThrow(/requestClosable/);
    });

    it('allows the full erasure answer with requestClosable and no pending items', () => {
      const { text } = renderDsarTemplate('erasure-answer', {
        ...FULL,
        retained: [],
        providerPending: [],
      });
      expect(text).toContain('Nie zachowaliśmy danych');
    });

    it('never says everything was erased in a partial answer', () => {
      const { text } = renderDsarTemplate('erasure-answer', { ...FULL, requestClosable: false });
      expect(text).not.toMatch(/wszystkie dane zostały usunięte/i);
      expect(text).toContain('Co usunęliśmy:');
      expect(text).toContain('Co pozostaje i na jakiej podstawie:');
      expect(text).toContain('Co wymaga działania dostawcy:');
      expect(text).toContain('Prezesa Urzędu Ochrony Danych Osobowych');
    });

    it('does not claim completion when retained or provider lists are absent', () => {
      const { text, missing } = renderDsarTemplate('erasure-answer', {
        ...FULL,
        retained: undefined,
        providerPending: undefined,
        requestClosable: undefined,
      });
      expect(missing).toEqual(expect.arrayContaining(['retained', 'providerPending']));
      expect(text).not.toContain('Nie zachowaliśmy');
    });

    it('marks a retained item without a basis as missing, never prefilled', () => {
      const { text, missing } = renderDsarTemplate('erasure-answer', {
        ...FULL,
        retained: [{ what: 'faktury', basis: '' }],
      });
      expect(missing).toContain('retained');
      expect(text).toContain('[DO UZUPEŁNIENIA: podstawa prawna zachowania danych]');
    });
  });

  describe('guards', () => {
    it('requires confirmation that the extension notice goes out in the first month', () => {
      expect(() =>
        renderDsarTemplate('extension-notice', { ...FULL, extensionSentWithinFirstMonth: false }),
      ).toThrow(DsarTemplateError);
    });

    it('extension notice carries the reason and the approved new date', () => {
      const { text } = renderDsarTemplate('extension-notice', FULL);
      expect(text).toContain('złożony charakter wniosku');
      expect(text).toContain('12 maja 2026');
    });

    it('refuses to ask for an ID card scan by default', () => {
      const v = { ...FULL, identityInfoRequested: ['skan dowodu osobistego'] };
      expect(() => renderDsarTemplate('identity-request', v)).toThrow(DsarTemplateError);
      expect(() =>
        renderDsarTemplate('identity-request', { ...v, allowIdDocumentRequest: true }),
      ).not.toThrow();
    });

    it('identity request states the minimum and no scan', () => {
      const { text } = renderDsarTemplate('identity-request', FULL);
      expect(text).toContain('art. 12 ust. 6 RODO');
      expect(text).toContain('Nie prosimy o przesłanie skanu');
    });

    it('refusal covers complaint and court remedy', () => {
      const { text } = renderDsarTemplate('refusal', FULL);
      expect(text).toContain('Prezesa Urzędu Ochrony Danych Osobowych');
      expect(text).toContain('przed sądem');
      expect(text).toContain('tylko częściowo');
      const full = renderDsarTemplate('refusal', { ...FULL, refusalType: 'full' }).text;
      expect(full).toContain('w żadnym zakresie');
      expect(full).not.toContain('częściowo');
    });

    it('recipient notice passes one identifier and no request reasons', () => {
      const { text } = renderDsarTemplate('recipient-notice', FULL);
      expect(text).toContain('art. 19 RODO');
      expect(text).toContain('adres e-mail osoby');
      expect(text).not.toContain('obowiązek przechowywania');
    });

    it('rejects an unknown template id', () => {
      expect(() => renderDsarTemplate('nope' as DsarTemplateId, FULL)).toThrow(/Unknown/);
    });
  });

  describe('variable injection', () => {
    const evil =
      'Jan\n\n# Nagłówek\n- punkt\n`kod` **pogrubienie** [link](http://x.test) {{requestDate}} <b>x</b> | a |';

    it.each(ids)('%s keeps injected values on one line without markup', (id) => {
      const v: DsarVariables = {
        ...FULL,
        requestSubject: evil,
        refusalReason: evil,
        extensionReason: evil,
        identityDoubts: evil,
        completedSummary: evil,
        dataDescription: evil,
        copyDescription: evil,
        erased: [evil],
        scopeQuestions: [evil],
      };
      const { text } = renderDsarTemplate(id, v);
      expect(text).not.toMatch(/`|\*\*|\{\{|<b>|\]\(/);
      expect(text).not.toMatch(/^# /m);
      for (const line of text.split('\n')) {
        expect(line).not.toMatch(/Jan\s*$/);
      }
      expect(text).not.toContain('Jan\n');
    });

    it('cannot forge a placeholder or a missing marker', () => {
      const { text, missing } = renderDsarTemplate('acknowledgement', {
        ...FULL,
        requestSubject: '[DO UZUPEŁNIENIA: x]',
      });
      expect(text).not.toContain('[DO UZUPEŁNIENIA');
      expect(missing).toEqual([]);
    });

    it('strips invisible and bidi controls', () => {
      const { text } = renderDsarTemplate('acknowledgement', {
        ...FULL,
        requestSubject: 'da\u200bne\u202e x',
      });
      expect(text).toContain('dane x');
    });
  });

  describe('review fixes', () => {
    it('access answer reports transfers and automated logic, absence goes to missing', () => {
      const ok = renderDsarTemplate('access-answer', FULL).text;
      expect(ok).toContain('art. 46 RODO');
      expect(ok).toContain('zasady, znaczenie i przewidywane skutki');
      const { missing } = renderDsarTemplate('access-answer', {
        ...FULL,
        thirdCountryTransfersApply: undefined,
        automatedDecisionsApply: undefined,
      });
      expect(missing).toEqual(['thirdCountryTransfersApply', 'automatedDecisionsApply']);
      const none = renderDsarTemplate('access-answer', {
        ...FULL,
        thirdCountryTransfersApply: false,
        automatedDecisionsApply: false,
      });
      expect(none.missing).toEqual([]);
      const needs = renderDsarTemplate('access-answer', { ...FULL, transferSafeguards: '' });
      expect(needs.missing).toEqual(['transferSafeguards']);
    });

    it('does not say "Nie zachowaliśmy" next to unconfirmed provider data', () => {
      const { text } = renderDsarTemplate('erasure-answer', {
        ...FULL,
        retained: [],
        providerPending: ['kopia u dostawcy'],
      });
      expect(text).not.toContain('Nie zachowaliśmy');
      expect(text).toContain('oczekujące na dostawcę');
    });

    it.each(['kod uzyskany w SMS', 'ID zamówienia', 'dowód zakupu'])('allows "%s"', (item) => {
      expect(() =>
        renderDsarTemplate('identity-request', { ...FULL, identityInfoRequested: [item] }),
      ).not.toThrow();
    });

    it.each([
      'kopia prawa jazdy',
      'skan paszportu',
      'legitymacja szkolna',
      'Zdjęcie dowodu osobistego',
    ])('blocks "%s"', (item) => {
      expect(() =>
        renderDsarTemplate('identity-request', { ...FULL, identityInfoRequested: [item] }),
      ).toThrow(/ID document/);
    });

    const BLOCKED = [
      'kopia dowodu',
      'zdjęcie dowodu',
      'zdjecie dowodu',
      'numer dowodu',
      'numer dowodu osobistego',
      'kopia karty pobytu',
      'kopia karty pobytu cudzoziemca',
      'selfie z dokumentem',
      'selfie z dokumentem tozsamosci',
      'skan dowodu osobistego',
      'skan paszportu',
      'kopia paszportu',
      'fotografia prawa jazdy',
      'numer prawa jazdy',
      'seria i numer dowodu',
      'dokument tożsamości',
      'kopia dokumentu tożsamości',
      'legitymacja studencka',
      'numer legitymacji',
      'numer PESEL',
      'zdjęcie ID',
      'ksero dowodu',
      'kserokopia dowodu osobistego',
      'nr dowodu',
      'foto dowodu',
      'fotka dowodu',
      'odpis dowodu',
      'seria i nr dowodu',
      'nr dokumentu tożsamości',
      'ksero karty pobytu',
      'dowód osob.',
      'dane z dowodu',
    ];
    const ALLOWED = [
      'dowód zakupu',
      'dowod wplaty',
      'kopia dowodu wpłaty',
      'kod uzyskany w SMS',
      'ID zamówienia',
      'numer zamówienia',
      'numer ID zamówienia',
      'potwierdzenie z adresu e-mail konta',
      'zalogowanie na konto',
      'data ostatniego zamówienia',
      'kopia umowy',
      'ID klienta i numer zamówienia',
      'numer dokumentu WZ',
      'numer dokumentu sprzedaży',
      'nr zamówienia',
      'nr faktury',
      'dane z dowodu zakupu',
    ];

    it('has a table of at least 25 phrases', () => {
      expect(BLOCKED.length + ALLOWED.length).toBeGreaterThanOrEqual(25);
    });

    it.each(BLOCKED)('identity request blocks "%s"', (item) => {
      expect(() =>
        renderDsarTemplate('identity-request', { ...FULL, identityInfoRequested: [item] }),
      ).toThrow(/ID document/);
    });

    it.each(ALLOWED)('identity request allows "%s"', (item) => {
      expect(() =>
        renderDsarTemplate('identity-request', { ...FULL, identityInfoRequested: [item] }),
      ).not.toThrow();
    });

    it('accepts only dates as deadlines', () => {
      for (const ok of ['2026-03-12', '12 marca 2026', '1 września 2026 r.', '12.03.2026']) {
        expect(renderDsarTemplate('acknowledgement', { ...FULL, deadline: ok }).text).toContain(ok);
      }
      for (const bad of [
        '30 dni od otrzymania',
        'miesiąc',
        '2026-02-30',
        '31 czerwca 2026',
        'jutro',
      ]) {
        expect(() => renderDsarTemplate('acknowledgement', { ...FULL, deadline: bad })).toThrow(
          /calendar date/,
        );
      }
      expect(() =>
        renderDsarTemplate('extension-notice', { ...FULL, extendedDeadline: 'za dwa miesiące' }),
      ).toThrow(DsarTemplateError);
    });
  });

  describe('not carried out and interim answer', () => {
    const reasons = [
      'provider_refused',
      'no_effect',
      'delivery_returned',
      'request_withdrawn',
    ] as const;

    it.each(reasons)('not-carried-out (%s) explains, says what next', (reason) => {
      const { text, missing } = renderDsarTemplate('not-carried-out', {
        ...FULL,
        notCarriedOutReason: reason,
      });
      expect(missing).toEqual([]);
      expect(text).toContain('Co nie zostało wykonane:');
      expect(text).toContain('Co dalej:');
      if (reason === 'request_withdrawn') {
        expect(text).not.toContain('Prezesa Urzędu');
      } else {
        expect(text).toContain('art. 12 ust. 4 RODO');
        expect(text).toContain('Prezesa Urzędu Ochrony Danych Osobowych');
        expect(text).toContain('przed sądem');
      }
    });

    it('missing reason is listed', () => {
      const { missing } = renderDsarTemplate('not-carried-out', {
        ...FULL,
        notCarriedOutReason: undefined,
      });
      expect(missing).toEqual(['notCarriedOutReason']);
    });

    it('interim answer never claims the deletion is finished', () => {
      const { text, missing } = renderDsarTemplate('interim-answer', FULL);
      expect(missing).toEqual([]);
      expect(text).toContain('To nie jest ostateczna odpowiedź');
      expect(text).toContain('nie potwierdzamy');
      expect(text).not.toMatch(/zostały usunięte(?! lub)|zostało zakończone|zrealizowany/);
      expect(() =>
        renderDsarTemplate('interim-answer', { ...FULL, promised: '30 dni od wpływu' }),
      ).toThrow(DsarTemplateError);
    });

    it('interim answer prints the promised date and does not claim the deadline is kept', () => {
      const { text } = renderDsarTemplate('interim-answer', { ...FULL, promised: '2026-04-10' });
      expect(text).toContain('10 kwietnia 2026');
      expect(text).toContain('nie przesądza o zachowaniu terminu');
    });

    it('interim answer carries the remedies when the case needs them', () => {
      expect(renderDsarTemplate('interim-answer', FULL).text).toContain('przed sądem');
      const none = renderDsarTemplate('interim-answer', { ...FULL, statesRemedies: false });
      expect(none.text).not.toContain('przed sądem');
      expect(none.missing).toEqual([]);
      const unknown = renderDsarTemplate('interim-answer', { ...FULL, statesRemedies: undefined });
      expect(unknown.missing).toEqual(['statesRemedies']);
      expect(unknown.text).toContain('[DO UZUPEŁNIENIA: czy pismo ma zawierać pouczenie');
    });

    it('empty done and in-progress lists are missing', () => {
      const { missing } = renderDsarTemplate('interim-answer', {
        ...FULL,
        doneSoFar: [],
        inProgress: [],
      });
      expect(missing).toEqual(['doneSoFar', 'inProgress']);
    });
  });

  describe('diacritics and tone', () => {
    it('keeps Polish letters intact (NFC)', () => {
      const decomposed = 'Zażółć gęślą jaźń'.normalize('NFD');
      const { text } = renderDsarTemplate('acknowledgement', {
        ...FULL,
        requestSubject: decomposed,
      });
      expect(text).toContain('Zażółć gęślą jaźń'.normalize('NFC'));
      expect(text).toContain('Jan Żółć');
    });

    it('uses correct diacritics in fixed text', () => {
      const { text } = renderDsarTemplate('erasure-answer', FULL);
      expect(text).toContain('usunęliśmy'.slice(0, 0) + 'Co usunęliśmy');
      expect(text).toContain('działania');
    });

    it('greets without gendered forms', () => {
      const { text } = renderDsarTemplate('acknowledgement', FULL);
      expect(text).not.toMatch(/Szanown|Pan(i)?\s+[A-ZŻ]/);
    });
  });
});

describe('information about a complaint', () => {
  it('is in the erasure answer unless somebody states that nothing stays', () => {
    const draft = renderDsarTemplate('erasure-answer', { ...FULL, retained: undefined });
    expect(draft.text).toContain('art. 77 RODO');
    expect(draft.missing).toContain('retained');
    const nothing = renderDsarTemplate('erasure-answer', {
      ...FULL,
      retained: [],
      requestClosable: true,
    });
    expect(nothing.text).not.toContain('art. 77 RODO');
  });

  it('names the authority once', () => {
    const { text } = renderDsarTemplate('refusal', FULL);
    expect(text.match(/Urzędu Ochrony Danych Osobowych/g)).toHaveLength(1);
    expect(text).toContain('ul. Stanisława Moniuszki 1A, 00-014 Warszawa');
  });
});
