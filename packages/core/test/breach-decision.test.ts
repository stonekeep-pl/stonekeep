import { describe, expect, it } from 'vitest';
import {
  BREACH_CODES,
  BREACH_LABEL_KEYS,
  BreachCardError,
  applyBreachEntry,
  assessBreachCard,
  createBreachCard,
  instantInTimeZone,
  localTimeToInstants,
  parseBreachCard,
  parseBreachEntryFile,
  recordBreachDecision,
  resolveInstant,
  updateBreachFacts,
  type BreachCard,
  type BreachFactKey,
  type BreachFactsInput,
} from '../src/breach-decision.js';

const HOUR = 3_600_000;
const NOW = new Date('2026-06-02T12:00:00Z');
const META = { at: '2026-06-01T12:00:00Z', role: 'security lead', reason: 'first record' };

/** A stolen, encrypted laptop: the key is safe and every relevant fact is known. */
const LAPTOP = {
  role: 'controller',
  occurredAt: '2026-06-01T06:00:00Z',
  detectedAt: '2026-06-01T08:00:00Z',
  breachEstablishedAt: '2026-06-01T10:00:00Z',
  controllerAwareAt: '2026-06-01T10:00:00Z',
  confidentiality: 'yes',
  integrity: 'no',
  availability: 'no',
  encrypted: 'yes',
  keyCompromised: 'no',
  recipients: 'unidentified',
  alreadyPublic: 'no',
  reversible: 'no',
  vulnerablePeople: 'no',
  possibleHarm: ['identity_theft_or_fraud'],
  harmSeverity: 'serious',
  measures: ['access_revoked'],
  measuresRemoveHighRisk: 'no',
  disproportionateEffort: 'no',
  dataCategories: ['contact', 'government_id', 'health'],
  records: 5000,
  people: { min: 1200, max: 1200, certain: true },
  establishedInPoland: 'yes',
  crossBorder: 'no',
} as const satisfies Record<string, unknown>;

type Facts = Partial<BreachFactsInput>;

const cardOf = (changes: Facts = {}): BreachCard =>
  createBreachCard({
    ...META,
    id: 'INC-1',
    facts: {
      ...LAPTOP,
      possibleHarm: [...LAPTOP.possibleHarm],
      measures: [...LAPTOP.measures],
      dataCategories: [...LAPTOP.dataCategories],
      ...changes,
    },
  });
const assess = (changes: Facts = {}, now = NOW) => assessBreachCard(cardOf(changes), now);
const suggestions = (changes: Facts = {}) => {
  const a = assess(changes);
  return [a.authority.suggestion, a.people.suggestion];
};
const codes = (reasons: readonly { code: string }[]) => reasons.map((r) => r.code);

function problemOf(run: () => unknown): BreachCardError {
  try {
    run();
  } catch (error) {
    if (error instanceof BreachCardError) return error;
    throw error;
  }
  throw new Error('expected a BreachCardError');
}

const AVAILABILITY_LOSS: Facts = {
  confidentiality: 'no',
  availability: 'yes',
  backupRestored: 'no',
  possibleHarm: ['health_or_safety'],
  dataCategories: ['contact'],
};

describe('suggestions depend on the circumstances, not on the categories', () => {
  it('differs for an encrypted laptop and a published dump with the same fields', () => {
    const dump: Facts = { encrypted: 'no', recipients: 'public' };
    const laptop = cardOf();
    const published = cardOf(dump);
    expect(published.facts.dataCategories).toEqual(laptop.facts.dataCategories);
    expect(published.facts.people).toEqual(laptop.facts.people);

    const a = assessBreachCard(laptop, NOW);
    expect(a.authority.suggestion).toBe('probably_not');
    expect(a.people.suggestion).toBe('probably_not');
    expect(a.people.exceptions.a_data_unreadable).toBe('applies');
    expect(a.authority.reasonsAgainst).toContainEqual({
      code: 'data_unreadable',
      fact: 'encrypted',
    });

    const b = assessBreachCard(published, NOW);
    expect(b.authority.suggestion).toBe('notify');
    expect(b.people.suggestion).toBe('notify');
    expect(b.people.exceptions.a_data_unreadable).toBe('does_not_apply');
    expect(codes(b.authority.reasonsFor)).toEqual(
      expect.arrayContaining(['not_encrypted', 'data_published', 'harm_serious']),
    );
  });

  it.each([{}, { encrypted: 'no', recipients: 'public' }, AVAILABILITY_LOSS] as Facts[])(
    'keeps the suggestion when only the categories change (%#)',
    (circumstances) => {
      const results = [['contact'], ['health', 'credential'], ['configured']].map(
        (dataCategories) => suggestions({ ...circumstances, dataCategories }),
      );
      expect(new Set(results.map(String)).size).toBe(1);
    },
  );

  it.each([
    ['PESEL', 'government_id'],
    ['Government_ID', 'government_id'],
    ['karty płatnicze', 'financial'],
    ['dane o zdrowiu', 'health'],
    ['hasła', 'credential'],
    ['adres e-mail', 'contact'],
  ])('refuses the unknown category "%s" and suggests %s', (typed, code) => {
    const error = problemOf(() => cardOf({ dataCategories: ['contact', typed] as never }));
    expect(error.fields).toEqual(['facts.dataCategories.1']);
    expect(error.message).toContain(`did you mean "${code}"?`);
    expect(error.message).toContain('allowed: contact, identity, government_id');
  });

  it('refuses a category it cannot guess without repeating it', () => {
    const error = problemOf(() => cardOf({ dataCategories: ['constructor'] as never }));
    expect(error.message).toContain('allowed: contact');
    expect(error.message).not.toMatch(/did you mean|constructor/);
  });

  it('leaves limited harm to a person when a category is not classified', () => {
    const { people } = assess({
      encrypted: 'no',
      possibleHarm: ['loss_of_control'],
      harmSeverity: 'limited',
      dataCategories: ['configured'],
    });
    expect(people.suggestion).toBe('needs_decision');
    expect(codes(people.reasonsFor)).toContain('category_not_classified');
  });

  it('reports categories as harms to check', () => {
    const { signals } = assess({ dataCategories: ['government_id', 'configured'] });
    expect(signals).toEqual([
      { category: 'configured', harmsToCheck: [] },
      { category: 'government_id', harmsToCheck: ['identity_theft_or_fraud', 'financial_loss'] },
    ]);
  });

  it('assesses the authority and the people separately', () => {
    expect(
      suggestions({
        encrypted: 'no',
        recipients: 'known_not_trusted',
        possibleHarm: ['loss_of_control'],
        harmSeverity: 'limited',
        dataCategories: ['contact'],
      }),
    ).toEqual(['notify', 'probably_not']);
  });

  it('does not take "limited" for granted with PESEL, finance or health at a stranger', () => {
    const stolen: Facts = { encrypted: 'no', recipients: 'unidentified', harmSeverity: 'limited' };
    const theft = assess({
      ...stolen,
      possibleHarm: ['identity_theft_or_fraud'],
      dataCategories: ['identity', 'government_id', 'financial'],
    });
    expect(theft.authority.suggestion).toBe('notify');
    expect(theft.people.suggestion).toBe('needs_decision');
    expect(codes(theft.people.reasonsFor)).toEqual(
      expect.arrayContaining(['limited_harm_to_confirm', 'category_often_high_risk']),
    );
    // Each of the two signals is enough on its own.
    for (const changes of [
      { possibleHarm: ['loss_of_control'], dataCategories: ['health'] },
      { possibleHarm: ['discrimination'], dataCategories: ['contact'] },
    ] as Facts[]) {
      expect(assess({ ...stolen, ...changes }).people.suggestion).toBe('needs_decision');
    }
  });

  it('asks a person when confidentiality is breached but nobody obtained the data', () => {
    for (const changes of [{}, { encrypted: 'no' }, { harmSeverity: 'limited' }] as Facts[]) {
      const a = assess({ ...changes, recipients: 'nobody' });
      expect(a.issues).toContain('recipients_conflict');
      for (const part of [a.authority, a.people]) {
        expect(part.suggestion).toBe('needs_decision');
        expect(part.limits).toContain('facts_conflict');
      }
    }
    expect(assess({ ...AVAILABILITY_LOSS, recipients: 'nobody' }).issues).toEqual([]);
  });

  it('leaves limited harm to a person when data is public or people are vulnerable', () => {
    const limited: Facts = { encrypted: 'no', harmSeverity: 'limited' };
    expect(suggestions({ ...limited, recipients: 'public' })).toEqual(['notify', 'needs_decision']);
    expect(suggestions({ ...limited, vulnerablePeople: 'yes' })).toEqual([
      'notify',
      'needs_decision',
    ]);
  });

  it('accepts a trusted recipient only once the effects are undone', () => {
    const trusted: Facts = { encrypted: 'no', recipients: 'trusted', harmSeverity: 'limited' };
    expect(suggestions({ ...trusted, reversible: 'yes' })).toEqual([
      'probably_not',
      'probably_not',
    ]);
    expect(suggestions({ ...trusted, reversible: 'no' })).toEqual([
      'needs_decision',
      'needs_decision',
    ]);
  });
});

describe('data that was already public', () => {
  /** Name, NIP and address of an entrepreneur, sent to the wrong customer without encryption. */
  const entrepreneur: Facts = {
    encrypted: 'no',
    recipients: 'known_not_trusted',
    dataCategories: ['identity', 'government_id', 'location'],
  };

  it('differs when the same columns come with data that was not public', () => {
    const publicOnly = cardOf({
      ...entrepreneur,
      alreadyPublic: 'yes',
      possibleHarm: [],
      harmSeverity: 'unknown',
    });
    // The same columns, with PESEL, financial data or purchases pointing to health beside them.
    const withMore = cardOf({
      ...entrepreneur,
      alreadyPublic: 'partly',
      possibleHarm: ['identity_theft_or_fraud', 'discrimination'],
      harmSeverity: 'serious',
    });
    expect(withMore.facts.dataCategories).toEqual(publicOnly.facts.dataCategories);

    const a = assessBreachCard(publicOnly, NOW);
    expect([a.authority.suggestion, a.people.suggestion]).toEqual(['probably_not', 'probably_not']);
    expect(codes(a.authority.reasonsAgainst)).toContain('data_already_public');
    // Not notifying does not release from the record.
    expect(a.duties.map((d) => d.code)).toContain('document_breach');

    const b = assessBreachCard(withMore, NOW);
    expect([b.authority.suggestion, b.people.suggestion]).toEqual(['notify', 'notify']);
    expect(codes(b.authority.reasonsFor)).toContain('non_public_data_included');
  });

  it('still needs a person when public data can do serious harm', () => {
    expect(suggestions({ ...entrepreneur, alreadyPublic: 'yes' })).toEqual([
      'needs_decision',
      'needs_decision',
    ]);
  });
});

describe('loss of availability without disclosure', () => {
  it('is a breach to notify when data is lost and people can be harmed', () => {
    const a = assess(AVAILABILITY_LOSS);
    expect(a.authority.suggestion).toBe('notify');
    expect(a.people.suggestion).toBe('notify');
    expect(codes(a.authority.reasonsFor)).toContain('data_not_restored');
    expect(a.authority.missingFacts).toEqual([]);
    // Encryption says nothing about lost data.
    expect(codes(a.authority.reasonsAgainst)).not.toContain('data_unreadable');
    expect(a.people.exceptions.a_data_unreadable).toBe('does_not_apply');
  });

  it('differs when a backup was restored and no harm was found', () => {
    expect(
      suggestions({
        ...AVAILABILITY_LOSS,
        backupRestored: 'yes',
        reversible: 'yes',
        possibleHarm: [],
        harmSeverity: 'unknown',
      }),
    ).toEqual(['probably_not', 'probably_not']);
  });

  it('points out contradicting harm facts instead of picking one', () => {
    const a = assess({
      ...AVAILABILITY_LOSS,
      backupRestored: 'yes',
      reversible: 'yes',
      possibleHarm: [],
    });
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.issues).toEqual(['harm_facts_conflict']);
  });

  it('is not excused by encryption when ransomware also locked the data', () => {
    const a = assess({ availability: 'yes', backupRestored: 'no' });
    expect(a.authority.suggestion).toBe('notify');
    expect(a.people.suggestion).toBe('notify');
    expect(a.people.exceptions.a_data_unreadable).toBe('does_not_apply');
  });

  it('stays open while it is not known whether data was also taken', () => {
    const a = assess({
      ...AVAILABILITY_LOSS,
      confidentiality: 'unknown',
      backupRestored: 'yes',
      reversible: 'yes',
      possibleHarm: [],
      harmSeverity: 'unknown',
    });
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.authority.missingFacts).toEqual(['confidentiality']);
  });
});

describe('unknown facts', () => {
  it('asks for a decision when it is not known whether the key is safe', () => {
    const a = assess({ keyCompromised: 'unknown' });
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.people.suggestion).toBe('needs_decision');
    expect(a.authority.missingFacts).toEqual(['keyCompromised']);
    expect(a.people.exceptions.a_data_unreadable).toBe('unknown');
    expect(suggestions({ keyCompromised: 'yes' })).toEqual(['notify', 'notify']);
  });

  const unknowns: [BreachFactKey, Facts][] = [
    ['confidentiality', { confidentiality: 'unknown' }],
    ['integrity', { integrity: 'unknown' }],
    ['availability', { availability: 'unknown' }],
    ['encrypted', { encrypted: 'unknown' }],
    ['keyCompromised', { keyCompromised: 'unknown' }],
    ['recipients', { recipients: 'unknown' }],
    ['alreadyPublic', { encrypted: 'no', alreadyPublic: 'unknown' }],
    ['backupRestored', { availability: 'yes', backupRestored: 'unknown' }],
    ['reversible', { reversible: 'unknown' }],
    ['vulnerablePeople', { vulnerablePeople: 'unknown' }],
    ['possibleHarm', { possibleHarm: 'unknown' }],
    ['harmSeverity', { harmSeverity: 'unknown' }],
    ['dataCategories', { dataCategories: [] }],
    ['people', { people: null }],
    ['breachEstablishedAt', { breachEstablishedAt: null, controllerAwareAt: null }],
  ];
  it.each(unknowns)('never turns an unknown %s into "not needed"', (field, changes) => {
    const a = assess(changes);
    expect(a.authority.missingFacts).toContain(field);
    expect(a.authority.suggestion).not.toBe('probably_not');
    expect(a.people.suggestion).not.toBe('probably_not');
  });

  it('holds its invariants for every combination of circumstances', () => {
    const answers = ['yes', 'no', 'unknown'] as const;
    const seen = new Set<string>();
    let broken = 0;
    for (const alreadyPublic of ['yes', 'partly', 'unknown'] as const) {
      const base = cardOf({ alreadyPublic, dataCategories: ['contact'] });
      for (const confidentiality of answers)
        for (const availability of answers)
          for (const encrypted of ['yes', 'partly', 'no', 'unknown'] as const)
            for (const keyCompromised of answers)
              for (const recipients of BREACH_CODES.recipients)
                for (const backupRestored of ['yes', 'partly', 'no', 'unknown'] as const)
                  for (const reversible of answers)
                    for (const possibleHarm of [
                      'unknown' as const,
                      [],
                      ['loss_of_control' as const],
                    ])
                      for (const harmSeverity of ['limited', 'serious', 'unknown'] as const) {
                        const facts = {
                          ...base.facts,
                          confidentiality,
                          availability,
                          encrypted,
                          keyCompromised,
                          recipients,
                          backupRestored,
                          reversible,
                          possibleHarm,
                          harmSeverity,
                        };
                        const { authority, people } = assessBreachCard({ ...base, facts }, NOW);
                        seen.add(`${authority.suggestion}/${people.suggestion}`);
                        const notNeeded = [authority, people].some(
                          (p) => p.suggestion === 'probably_not' && p.missingFacts.length > 0,
                        );
                        // A high risk is also a risk.
                        const inconsistent =
                          (people.suggestion === 'notify' && authority.suggestion !== 'notify') ||
                          (authority.suggestion === 'probably_not' &&
                            people.suggestion !== 'probably_not');
                        if (notNeeded || inconsistent) broken += 1;
                      }
    }
    expect(broken).toBe(0);
    expect([...seen].sort()).toEqual([
      'needs_decision/needs_decision',
      'notify/needs_decision',
      'notify/notify',
      'notify/probably_not',
      'probably_not/probably_not',
    ]);
  });

  it('stores everything that was not given as unknown', () => {
    const card = createBreachCard({
      ...META,
      id: 'INC-2',
      facts: { role: 'controller', detectedAt: '2026-06-01T08:00:00Z' },
    });
    const a = assessBreachCard(card, NOW);
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.authority.limits).toEqual(['breach_not_established', 'facts_missing']);
    expect(a.authority.decision).toBeNull();
    expect(a.people.exceptions).toEqual({
      a_data_unreadable: 'unknown',
      b_high_risk_removed: 'unknown',
      c_disproportionate_effort: 'unknown',
    });
  });

  it('treats a card without any breach type as incomplete', () => {
    const a = assess({ confidentiality: 'no' });
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.issues).toContain('no_breach_type');
  });
});

describe('Art. 34(3) exceptions', () => {
  const dump: Facts = { encrypted: 'no', recipients: 'public' };

  it('needs a recorded measure behind point b', () => {
    const claimed = assess({ ...dump, measuresRemoveHighRisk: 'yes', measures: [] });
    expect(claimed.people.suggestion).toBe('needs_decision');
    expect(claimed.people.missingFacts).toEqual(['measures']);
    expect(claimed.people.exceptions.b_high_risk_removed).toBe('unknown');

    const backed = assess({
      ...dump,
      measuresRemoveHighRisk: 'yes',
      measures: ['publication_removed'],
    });
    expect(backed.people.suggestion).toBe('probably_not');
    expect(codes(backed.people.reasonsAgainst)).toContain('high_risk_removed');
    // The measures do not release from the notification to the authority.
    expect(backed.authority.suggestion).toBe('notify');
    expect(codes(backed.authority.reasonsAgainst)).not.toContain('high_risk_removed');
  });

  it.each([['other'], ['backup_restored'], ['access_revoked'], ['credentials_reset']] as const)(
    'does not accept %s as undoing a publication of PESEL numbers',
    (measure) => {
      const { people } = assess({ ...dump, measuresRemoveHighRisk: 'yes', measures: [measure] });
      expect(people.suggestion).toBe('needs_decision');
      expect(people.exceptions.b_high_risk_removed).toBe('unknown');
      expect(people.missingFacts).toContain('measures');
      expect(codes(people.reasonsFor)).toContain('measures_not_sufficient');
      expect(codes(people.reasonsAgainst)).not.toContain('high_risk_removed');
    },
  );

  it.each([['keys_rotated'], ['access_revoked'], ['keys_rotated', 'access_revoked']] as const)(
    'does not accept %s after a theft of readable data',
    (...measures) => {
      const theft: Facts = { encrypted: 'no', measuresRemoveHighRisk: 'yes' };
      const given = measures.filter((m) => typeof m === 'string');
      expect(assess({ ...theft, measures: given }).people.suggestion).toBe('needs_decision');
      expect(assess({ ...theft, measures: [...given, 'data_recovered'] }).people.suggestion).toBe(
        'probably_not',
      );
    },
  );

  it('needs point b to cover every part of the breach', () => {
    const both: Facts = {
      ...dump,
      measuresRemoveHighRisk: 'yes',
      measures: ['publication_removed'],
      availability: 'yes',
    };
    expect(assess({ ...both, backupRestored: 'no' }).people.suggestion).toBe('needs_decision');
    const settled = assess({
      ...both,
      backupRestored: 'no',
      measures: ['publication_removed', 'data_recovered'],
    });
    expect(settled.people.suggestion).toBe('probably_not');
  });

  it('changes only the form of communication under point c', () => {
    const { people } = assess({ ...dump, disproportionateEffort: 'yes' });
    expect(people.suggestion).toBe('notify');
    expect(people.form).toBe('public_communication');
  });
});

describe('72-hour deadline', () => {
  it.each([
    ['clock goes back', '2026-10-23T10:00:00+02:00', '2026-10-26T09:00:00+01:00'],
    ['clock goes forward', '2026-03-27T10:00:00+01:00', '2026-03-30T11:00:00+02:00'],
    ['no clock change', '2026-06-05T10:00:00+02:00', '2026-06-08T10:00:00+02:00'],
  ])('counts 72 real hours in Europe/Warsaw: %s', (_name, aware, expected) => {
    const { at } = assess({ controllerAwareAt: aware }).deadline;
    expect(Date.parse(at ?? '') - Date.parse(aware)).toBe(72 * HOUR);
    expect(instantInTimeZone(at ?? '', 'Europe/Warsaw')).toBe(expected);
  });

  it('is not derived from detection or establishment', () => {
    const a = assess({ controllerAwareAt: null });
    expect(a.deadline).toEqual({
      at: null,
      noDeadlineReason: 'awareness_not_set',
      state: 'not_running',
      remainingMs: null,
      delayReasonsRequired: false,
      delayReasonsMissing: false,
    });
    expect(a.issues).toContain('awareness_not_recorded');
  });

  it('points out awareness recorded later than the processor report', () => {
    expect(assess({ controllerInformedAt: '2026-06-01T09:00:00Z' }).issues).toEqual([
      'awareness_after_processor_report',
    ]);
  });

  it('requires reasons for the delay once it has passed', () => {
    const end = Date.parse(LAPTOP.controllerAwareAt) + 72 * HOUR;
    const onTime = assess({}, new Date(end)).deadline;
    expect(onTime).toMatchObject({ state: 'running', remainingMs: 0, delayReasonsRequired: false });

    const late = assess({}, new Date(end + 1));
    expect(late.deadline).toMatchObject({
      state: 'passed',
      remainingMs: -1,
      delayReasonsRequired: true,
      delayReasonsMissing: true,
    });
    expect(late.duties.map((d) => d.code)).toContain('give_reasons_for_delay');
  });

  it('asks for no reasons after a decision not to notify, until facts change', () => {
    const later = new Date('2026-09-01T00:00:00Z');
    const decided = recordBreachDecision(cardOf(), {
      subject: 'authority',
      outcome: 'do_not_notify',
      role: 'management board',
      decidedAt: '2026-06-01T13:00:00Z',
      justification: 'data unreadable',
    });
    const a = assessBreachCard(decided, later);
    expect(a.deadline).toMatchObject({
      state: 'passed',
      delayReasonsRequired: false,
      delayReasonsMissing: false,
    });
    expect(a.duties.map((d) => d.code)).not.toContain('give_reasons_for_delay');

    const changed = updateBreachFacts(
      decided,
      { keyCompromised: 'yes' },
      { at: '2026-06-02T09:00:00Z', role: 'incident lead', reason: 'key found' },
    );
    expect(assessBreachCard(changed, later).deadline.delayReasonsRequired).toBe(true);
    // Sent late after all: the delay must be explained whatever was decided before.
    const sent = updateBreachFacts(
      decided,
      { notifiedAt: '2026-06-20T09:00:00Z' },
      { at: '2026-06-20T10:00:00Z', role: 'incident lead', reason: 'sent' },
    );
    expect(assessBreachCard(sent, later).deadline.delayReasonsRequired).toBe(true);
  });

  it('judges a sent notification by when it was sent', () => {
    const later = new Date('2026-07-01T00:00:00Z');
    expect(assess({ notifiedAt: '2026-06-04T10:00:00Z' }, later).deadline).toMatchObject({
      state: 'notified_in_time',
      delayReasonsRequired: false,
    });
    expect(
      assess({ notifiedAt: '2026-06-04T10:01:00Z', delayReasons: 'scope unclear' }, later).deadline,
    ).toMatchObject({
      state: 'notified_late',
      delayReasonsRequired: true,
      delayReasonsMissing: false,
    });
  });

  it('does not run for a processor, who informs the controller', () => {
    const a = assess({ role: 'processor' }, new Date('2026-07-01T00:00:00Z'));
    expect(a.deadline).toMatchObject({
      at: null,
      noDeadlineReason: 'role_is_processor',
      delayReasonsRequired: false,
    });
    expect(a.duties).toContainEqual({
      code: 'inform_controller_without_undue_delay',
      holder: 'processor',
      article: { article: 33, paragraph: 2 },
    });
    // Even a safe laptop is for the controller to assess.
    expect(a.authority.suggestion).toBe('needs_decision');
    expect(a.people.limits).toContain('controller_decides');
  });

  it('rejects an invalid current time instead of hiding a missed deadline', () => {
    expect(problemOf(() => assess({}, new Date('x'))).fields).toEqual(['now']);
  });
});

describe('local times', () => {
  it('returns both instants of a repeated hour and none of a skipped one', () => {
    expect(localTimeToInstants('2026-10-25T02:30', 'Europe/Warsaw')).toEqual([
      '2026-10-25T00:30:00.000Z',
      '2026-10-25T01:30:00.000Z',
    ]);
    expect(localTimeToInstants('2026-03-29T02:30', 'Europe/Warsaw')).toEqual([]);
    expect(localTimeToInstants('2026-06-01T10:00', 'Europe/Warsaw')).toEqual([
      '2026-06-01T08:00:00.000Z',
    ]);
    expect(localTimeToInstants('2026-06-01T10:00', 'UTC')).toEqual(['2026-06-01T10:00:00.000Z']);
  });

  it.each(['2026-06-01T10:00', '2026-06-01', '2026-02-30T10:00:00Z', 'yesterday'])(
    'rejects %s as an instant',
    (detectedAt) => {
      expect(problemOf(() => cardOf({ detectedAt })).fields).toEqual(['facts.detectedAt']);
    },
  );
});

describe('late clarification', () => {
  const later = { at: '2026-06-02T09:00:00Z', role: 'incident lead', reason: 'key found in logs' };

  it('adds an entry with the old and new value and leaves the deadline alone', () => {
    const card = cardOf();
    const updated = updateBreachFacts(card, { keyCompromised: 'yes' }, later);
    expect(card.facts.keyCompromised).toBe('no');
    expect(card.history).toHaveLength(1);
    expect(updated.history.slice(0, 1)).toEqual(card.history);
    expect(updated.history[1]).toEqual({
      revision: 2,
      at: '2026-06-02T09:00:00.000Z',
      role: 'incident lead',
      reason: 'key found in logs',
      kind: 'fact',
      field: 'keyCompromised',
      oldValue: 'no',
      newValue: 'yes',
    });
    const [before, after] = [assessBreachCard(card, NOW), assessBreachCard(updated, NOW)];
    expect(after.deadline).toEqual(before.deadline);
    expect(before.authority.suggestion).toBe('probably_not');
    expect(after.authority.suggestion).toBe('notify');
  });

  it('moves the awareness time only when confirmed, and shows the change', () => {
    const card = cardOf();
    const change = { controllerAwareAt: '2026-06-01T20:00:00Z' };
    const error = problemOf(() => updateBreachFacts(card, change, later));
    expect(error.problem).toBe('deadline_change_not_confirmed');
    expect(error.fields).toEqual(['controllerAwareAt']);

    const moved = updateBreachFacts(card, change, { ...later, confirmDeadlineChange: true });
    const a = assessBreachCard(moved, NOW);
    expect(a.deadline.at).toBe('2026-06-04T20:00:00.000Z');
    expect(a.awarenessChanges).toMatchObject([
      { oldValue: '2026-06-01T10:00:00.000Z', newValue: '2026-06-01T20:00:00.000Z' },
    ]);
    expect(a.issues).toContain('awareness_after_establishment');
  });

  it('removes or moves the notification time only when confirmed', () => {
    const card = cardOf({ notifiedAt: '2026-06-01T20:00:00Z' });
    for (const notifiedAt of [null, '2026-06-01T15:00:00Z']) {
      const error = problemOf(() => updateBreachFacts(card, { notifiedAt }, later));
      expect(error.problem).toBe('deadline_change_not_confirmed');
      expect(error.fields).toEqual(['notifiedAt']);
      const confirmed = { ...later, confirmDeadlineChange: true };
      expect(updateBreachFacts(card, { notifiedAt }, confirmed).history).toHaveLength(2);
    }
    // Recording it for the first time needs no confirmation.
    expect(updateBreachFacts(cardOf(), { notifiedAt: later.at }, later).history).toHaveLength(2);
  });

  it('does not let a role change drop the deadline unnoticed', () => {
    const error = problemOf(() => updateBreachFacts(cardOf(), { role: 'processor' }, later));
    expect(error.problem).toBe('deadline_change_not_confirmed');
  });

  it('records a first awareness time without confirmation', () => {
    const card = updateBreachFacts(
      cardOf({ controllerAwareAt: null }),
      { controllerAwareAt: '2026-06-01T11:00:00Z' },
      later,
    );
    expect(assessBreachCard(card, NOW).deadline.at).toBe('2026-06-04T11:00:00.000Z');
  });

  it('ignores the same moment written with another offset', () => {
    const card = cardOf();
    expect(updateBreachFacts(card, { controllerAwareAt: '2026-06-01T12:00:00+02:00' }, later)).toBe(
      card,
    );
  });

  it('rejects entries dated before the last one and unknown fields', () => {
    const early = { ...later, at: '2026-05-01T00:00:00Z' };
    expect(problemOf(() => updateBreachFacts(cardOf(), { reversible: 'yes' }, early)).problem).toBe(
      'entry_out_of_order',
    );
    const misspelled = { keyComprimised: 'yes' } as Facts;
    expect(problemOf(() => updateBreachFacts(cardOf(), misspelled, later)).fields).toEqual([
      'keyComprimised',
    ]);
  });
});

describe('human decision', () => {
  const decide = (card: BreachCard, outcome: 'notify' | 'do_not_notify', decidedAt: string) =>
    recordBreachDecision(card, {
      subject: 'authority',
      outcome,
      role: 'management board',
      decidedAt,
      justification: 'assessed with the DPO',
    });

  it('is kept apart from the suggestion and may differ from it', () => {
    const card = decide(cardOf(), 'notify', '2026-06-01T13:00:00Z');
    const a = assessBreachCard(card, NOW);
    expect(a.authority.suggestion).toBe('probably_not');
    expect(a.authority.decision).toEqual({
      outcome: 'notify',
      role: 'management board',
      decidedAt: '2026-06-01T13:00:00.000Z',
      justification: 'assessed with the DPO',
      relayedFromController: false,
      revision: 2,
    });
    expect(a.people.decision).toBeNull();
  });

  it('needs a review after new facts, but not after the notification itself', () => {
    const meta = { at: '2026-06-02T09:00:00Z', role: 'incident lead', reason: 'update' };
    const card = decide(cardOf(), 'do_not_notify', '2026-06-01T13:00:00Z');
    const sent = updateBreachFacts(card, { notifiedAt: '2026-06-02T08:00:00Z' }, meta);
    expect(assessBreachCard(sent, NOW).authority.decisionNeedsReview).toBe(false);
    const changed = updateBreachFacts(sent, { keyCompromised: 'yes' }, meta);
    expect(assessBreachCard(changed, NOW).authority.decisionNeedsReview).toBe(true);

    const again = decide(changed, 'notify', '2026-06-02T10:00:00Z');
    expect(assessBreachCard(again, NOW).authority.decisionNeedsReview).toBe(false);
    expect(again.history.at(-1)).toMatchObject({
      kind: 'decision',
      oldValue: { outcome: 'do_not_notify' },
      newValue: { outcome: 'notify' },
    });
  });

  describe('taken before the facts changed', () => {
    const old = {
      subject: 'authority' as const,
      outcome: 'do_not_notify' as const,
      role: 'management board',
      decidedAt: '2026-06-01T13:00:00Z',
      justification: 'data encrypted',
    };
    const meta = { at: '2026-06-02T09:00:30Z', role: 'incident lead', reason: 'key found' };
    const changed = (): BreachCard =>
      updateBreachFacts(recordBreachDecision(cardOf(), old), { keyCompromised: 'yes' }, meta);
    const review = (card: BreachCard) => assessBreachCard(card, NOW).authority.decisionNeedsReview;
    const at = '2026-06-02T09:10:00Z';

    it('is not renewed by the same block in the entry that changes the facts', () => {
      const entry = parseBreachEntryFile(
        JSON.stringify({
          role: 'incident lead',
          reason: 'key found',
          facts: { keyCompromised: 'yes' },
          decisions: [old],
        }),
      );
      const before = recordBreachDecision(cardOf(), old);
      const after = applyBreachEntry(before, entry, { at: new Date(at) });
      expect(after.history.filter((e) => e.kind === 'decision')).toHaveLength(1);
      expect(review(after)).toBe(true);
      // The same file again, e.g. after a failed report, adds nothing.
      expect(applyBreachEntry(after, entry, { at: new Date(at) })).toBe(after);
    });

    it('is not renewed by an older time or by the same reasons', () => {
      // Later than the first decision, but still before the facts changed.
      const olderTime = {
        ...old,
        justification: 'checked the new facts too',
        decidedAt: '2026-06-01T14:00:00Z',
        at,
      };
      expect(review(recordBreachDecision(changed(), olderTime))).toBe(true);
      const sameReasons = { ...old, justification: 'Data  encrypted', decidedAt: at };
      expect(review(recordBreachDecision(changed(), sameReasons))).toBe(true);
    });

    it('is renewed by a later decision with its own reasons', () => {
      const renewed = { ...old, justification: 'key was rotated before use', decidedAt: at };
      expect(review(recordBreachDecision(changed(), renewed))).toBe(false);
      // Typed to the minute, in the same minute as the facts were saved.
      const sameMinute = { ...renewed, decidedAt: '2026-06-02T09:00:00Z', at };
      expect(review(recordBreachDecision(changed(), sameMinute))).toBe(false);
    });
  });

  it('does not let an old entry replace a newer decision', () => {
    const first = {
      subject: 'authority' as const,
      outcome: 'do_not_notify' as const,
      role: 'management board',
      decidedAt: '2026-06-01T13:00:00Z',
      justification: 'data encrypted',
    };
    const second = {
      ...first,
      outcome: 'notify' as const,
      decidedAt: '2026-06-01T18:00:00Z',
      justification: 'key not safe',
    };
    const at = '2026-06-02T09:00:00Z';
    const card = recordBreachDecision(recordBreachDecision(cardOf(), first), second);
    const superseded = (input: typeof first) =>
      problemOf(() => recordBreachDecision(card, { ...input, at })).problem;
    expect(superseded(first)).toBe('decision_superseded');
    // Any older decision, also with other words.
    expect(superseded({ ...first, justification: 'something else' })).toBe('decision_superseded');

    // Two decisions with the same time: the replaced one still does not come back.
    const sameTime = recordBreachDecision(recordBreachDecision(cardOf(), first), {
      ...second,
      decidedAt: first.decidedAt,
    });
    expect(problemOf(() => recordBreachDecision(sameTime, { ...first, at })).problem).toBe(
      'decision_superseded',
    );
    // The other subject has its own decisions.
    const people = recordBreachDecision(card, { ...first, subject: 'people', at });
    expect(people.decisions.authority?.outcome).toBe('notify');
  });

  it('tells facts entered together with a decision from facts changed after it', () => {
    const entry = (facts: Record<string, unknown>, decidedAt: string) =>
      applyBreachEntry(
        cardOf({ occurredAt: null }),
        parseBreachEntryFile(
          JSON.stringify({
            role: 'incident lead',
            reason: 'update',
            facts,
            decisions: [
              {
                subject: 'authority',
                outcome: 'notify',
                role: 'management board',
                decidedAt,
                justification: 'new assessment',
              },
            ],
          }),
        ),
        { at: new Date('2026-06-02T09:00:00Z') },
      );
    const reason = (card: BreachCard) => assessBreachCard(card, NOW).authority.reviewReason;
    const dated = { occurredAt: '2026-06-01T07:00:00Z' };
    expect(reason(entry(dated, '2026-06-01T15:00:00Z'))).toBeNull();
    expect(reason(entry(dated, '2026-06-01T06:00:00Z'))).toBe('facts_entered_with_decision');
    // A fact without a time of its own: the order cannot be known.
    const undated = { ...dated, keyCompromised: 'yes' };
    expect(reason(entry(undated, '2026-06-01T15:00:00Z'))).toBe('facts_entered_with_decision');
  });

  it('takes only a marked decision of the controller on a processor card', () => {
    const card = cardOf({ role: 'processor' });
    const input = {
      subject: 'authority' as const,
      outcome: 'notify' as const,
      role: 'controller, management board',
      decidedAt: '2026-06-01T13:00:00Z',
      justification: 'passed on by the controller',
    };
    expect(problemOf(() => recordBreachDecision(card, input)).fields).toEqual([
      'relayedFromController',
    ]);
    const relayed = recordBreachDecision(card, { ...input, relayedFromController: true });
    expect(relayed.decisions.authority?.relayedFromController).toBe(true);
  });

  it('allows a preliminary notification to the authority only', () => {
    const input = {
      outcome: 'notify_preliminary' as const,
      role: 'management board',
      decidedAt: '2026-06-01T13:00:00Z',
      justification: 'scope still being checked',
    };
    const card = recordBreachDecision(cardOf(), { ...input, subject: 'authority' });
    expect(card.decisions.authority?.outcome).toBe('notify_preliminary');
    expect(
      problemOf(() => recordBreachDecision(cardOf(), { ...input, subject: 'people' })).fields,
    ).toEqual(['outcome']);
  });

  it('requires a justification', () => {
    const error = problemOf(() =>
      recordBreachDecision(cardOf(), {
        subject: 'people',
        outcome: 'do_not_notify',
        role: 'management board',
        decidedAt: '2026-06-01T13:00:00Z',
        justification: ' ',
      }),
    );
    expect(error.fields).toEqual(['justification']);
  });
});

describe('records and people', () => {
  it('keeps the two counts separate and never fills one from the other', () => {
    const card = cardOf({ people: null, records: 5000 });
    expect(card.facts).toMatchObject({ records: 5000, people: null });
    expect(assessBreachCard(card, NOW).authority.missingFacts).toEqual(['people']);
  });

  it('accepts a range only as an uncertain count', () => {
    expect(cardOf({ people: { min: 100, max: 900, certain: false } }).facts.people?.max).toBe(900);
    for (const people of [
      { min: 100, max: 900, certain: true },
      { min: 900, max: 100, certain: false },
      { min: -1, max: 5, certain: false },
    ]) {
      expect(problemOf(() => cardOf({ people })).problem).toBe('invalid_input');
    }
  });
});

describe('always', () => {
  it.each([{}, { encrypted: 'no', recipients: 'public' }, { role: 'processor' }] as Facts[])(
    'names the documentation duty and phased information (%#)',
    (changes) => {
      const { duties } = assess(changes);
      expect(duties).toContainEqual({
        code: 'document_breach',
        holder: 'controller',
        article: { article: 33, paragraph: 5 },
      });
      expect(duties.map((d) => d.code)).toContain('phased_information_possible');
    },
  );

  it.each([
    ['yes', 'no', 'uodo', 'polish_establishment_only'],
    ['yes', 'yes', 'to_be_confirmed', 'cross_border'],
    ['yes', 'unknown', 'to_be_confirmed', 'cross_border_unknown'],
    ['unknown', 'no', 'to_be_confirmed', 'establishment_unknown'],
    ['no', 'no', 'to_be_confirmed', 'not_established_in_poland'],
  ] as const)(
    'established in Poland %s, cross-border %s: %s',
    (establishedInPoland, crossBorder, authority, reason) => {
      expect(assess({ establishedInPoland, crossBorder }).competentAuthority).toEqual({
        authority,
        reason,
      });
    },
  );
});

describe('stored cards', () => {
  const stored = () => {
    const updated = updateBreachFacts(
      cardOf(),
      { people: { min: 10, max: 20, certain: false }, possibleHarm: [] },
      { at: '2026-06-02T09:00:00Z', role: 'incident lead', reason: 'count' },
    );
    const decided = recordBreachDecision(updated, {
      subject: 'people',
      outcome: 'do_not_notify',
      role: 'management board',
      decidedAt: '2026-06-02T10:00:00Z',
      justification: 'data unreadable',
    });
    return { decided, json: JSON.parse(JSON.stringify(decided)) as BreachCard };
  };

  it('survives a round trip through JSON', () => {
    const { decided, json } = stored();
    expect(parseBreachCard(json)).toEqual(decided);
  });

  it('reports facts changed outside the history', () => {
    const { json } = stored();
    json.facts.controllerAwareAt = '2026-06-02T10:00:00.000Z';
    const error = problemOf(() => parseBreachCard(json));
    expect(error.problem).toBe('history_mismatch');
    expect(error.fields).toEqual(['facts.controllerAwareAt']);
  });

  it('reports a removed history entry', () => {
    const { json } = stored();
    json.history.splice(1, 1);
    expect(problemOf(() => parseBreachCard(json)).problem).toBe('history_mismatch');
  });

  it('does not repeat rejected values in the error', () => {
    const { json } = stored();
    const bad = { ...json, facts: { ...json.facts, recipients: 'jan.testowy@example.test' } };
    const error = problemOf(() => parseBreachCard(bad));
    expect(error.fields).toEqual(['facts.recipients']);
    expect(error.message).not.toContain('example.test');
  });
});

describe('entry files', () => {
  const AT = new Date('2026-06-02T09:00:00Z');
  const FIRST = `
id: INC-7
role: security lead
reason: first findings
facts:
  role: controller
  detectedAt: 2026-06-01 10:00
  encrypted: yes
  records: 1200
`;

  it('creates a card, then appends facts and a decision', () => {
    const card = applyBreachEntry(null, parseBreachEntryFile(FIRST), { at: AT });
    // Times without an offset are Polish local time; nothing is made up for awareness.
    expect(card.facts).toMatchObject({
      detectedAt: '2026-06-01T08:00:00.000Z',
      controllerAwareAt: null,
      encrypted: 'yes',
      keyCompromised: 'unknown',
      records: 1200,
    });
    const entry = parseBreachEntryFile(
      JSON.stringify({
        id: 'INC-7',
        role: 'incident lead',
        reason: 'confirmed',
        facts: { controllerAwareAt: '2026-06-01T12:00+02:00' },
        decisions: [
          {
            subject: 'authority',
            outcome: 'notify',
            role: 'management board',
            decidedAt: '2026-06-02T10:30',
            justification: 'risk not excluded',
          },
        ],
      }),
    );
    const next = applyBreachEntry(card, entry, { at: AT });
    expect(next.history.map((e) => [e.revision, e.kind])).toEqual([
      [1, 'created'],
      [2, 'fact'],
      [3, 'decision'],
    ]);
    expect(next.decisions.authority?.decidedAt).toBe('2026-06-02T08:30:00.000Z');
    expect(parseBreachCard(JSON.parse(JSON.stringify(next)))).toEqual(next);
  });

  it('refuses a local time that happened twice or never, and a date without a time', () => {
    const at = (time: string) => () => resolveInstant(time, 'Europe/Warsaw', 'facts.detectedAt');
    expect(problemOf(at('2026-10-25T02:30')).message).toContain('happened twice');
    expect(problemOf(at('2026-03-29T02:30')).message).toContain('does not exist');
    expect(problemOf(at('2026-03-29')).problem).toBe('invalid_input');
    expect(resolveInstant('2026-10-25T02:30+01:00', 'Europe/Warsaw', 'x')).toBe(
      '2026-10-25T01:30:00.000Z',
    );
  });

  it('refuses an entry for another card, a missing id and broken files', () => {
    const card = applyBreachEntry(null, parseBreachEntryFile(FIRST), { at: AT });
    const other = parseBreachEntryFile(FIRST.replace('INC-7', 'INC-8'));
    expect(problemOf(() => applyBreachEntry(card, other, { at: AT })).fields).toEqual(['id']);
    const noId = parseBreachEntryFile(FIRST.replace('id: INC-7', ''));
    expect(problemOf(() => applyBreachEntry(null, noId, { at: AT })).fields).toEqual(['id']);
    const broken = problemOf(() => parseBreachEntryFile('facts: { jan.testowy@example.test'));
    expect(broken.message).not.toContain('example.test');
    expect(problemOf(() => parseBreachEntryFile(`${FIRST}timeZone: Mars/Base`)).fields).toEqual([
      'timeZone',
    ]);
  });
});

describe('label keys', () => {
  it('lists every code once', () => {
    expect(new Set(BREACH_LABEL_KEYS).size).toBe(BREACH_LABEL_KEYS.length);
    expect(BREACH_LABEL_KEYS).toContain('reasonFor.data_published');
    expect(BREACH_LABEL_KEYS).toContain('fact.controllerAwareAt');
  });

  it('covers the codes used in an assessment', () => {
    const keys = new Set<string>(BREACH_LABEL_KEYS);
    for (const changes of [
      {},
      { encrypted: 'no', recipients: 'public' },
      AVAILABILITY_LOSS,
      { role: 'processor' },
    ] as Facts[]) {
      const a = assess(changes, new Date('2026-07-01T00:00:00Z'));
      const used = [
        `deadlineState.${a.deadline.state}`,
        `authority.${a.competentAuthority.authority}`,
        `authorityReason.${a.competentAuthority.reason}`,
        `form.${a.people.form}`,
        ...Object.entries(a.people.exceptions).flatMap(([k, v]) => [
          `exception.${k}`,
          `exceptionState.${v}`,
        ]),
        ...a.duties.map((d) => `duty.${d.code}`),
        ...a.issues.map((i) => `issue.${i}`),
        ...a.signals.flatMap((s) => s.harmsToCheck.map((h) => `harm.${h}`)),
        ...[a.authority, a.people].flatMap((p) => [
          `suggestion.${p.suggestion}`,
          ...p.limits.map((l) => `limit.${l}`),
          ...p.missingFacts.map((m) => `fact.${m}`),
          ...p.reasonsFor.map((r) => `reasonFor.${r.code}`),
          ...p.reasonsAgainst.map((r) => `reasonAgainst.${r.code}`),
        ]),
      ];
      expect(used.filter((k) => !keys.has(k))).toEqual([]);
    }
  });
});
