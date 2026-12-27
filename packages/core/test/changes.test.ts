/**
 * Rules of the client for a pull request. Hand-made findings of both origins go through the same
 * door; the two revisions and every name are invented.
 */
import { describe, expect, it } from 'vitest';
import {
  changeToGithub,
  changeToGitlab,
  changeToSarif,
  mergeTransfers,
  parseChangePolicy,
  policyRef,
  renderChangeMarkdown,
  renderChangeText,
  reviewChanges,
  reviewRevisions,
  transfersFromFlows,
  transfersFromPaths,
  transfersFromSchema,
  type ChangeReview,
  type FlowFinding,
  type PathFindingV2,
  type Place,
  type ReviewSnapshot,
  type Scope,
  type Transfer,
} from '../src/index.js';
import type { DataMapField } from '../src/types.js';

const today = '2026-12-19';
const scope: Scope = { organization: 'wisla', project: 'sklep' };

const field = (id: string, category = 'contact', file = 'db/1.sql', line = 1): DataMapField => {
  const [entity = '', name = ''] = id.split('.');
  return {
    id,
    entity,
    field: name,
    category,
    rule: 'r',
    confidence: 0.9,
    source: 'sql',
    location: { file, line },
  };
};
const email = field('users.email');
const phone = field('users.telefon');
const pesel = field('users.pesel', 'government_id', 'db/2.sql');
const snap = (fields: DataMapField[], answers?: Record<string, object>): ReviewSnapshot => ({
  map: { version: 1, fields },
  ...(answers && { policy: { version: 1, blocking: [], fields: answers, exceptions: [] } }),
});

const place = (file = 'src/a.ts', more: Partial<Place> = {}): Place => ({
  file,
  line: 5,
  protection: 'none',
  certain: true,
  ...more,
});
/** Hand-written finding of a code analysis. */
const path = (
  fieldId: string,
  sink: Transfer['sink'],
  recipient?: string,
  places: Place[] = [place()],
  category = 'contact',
  of: Scope = scope,
): Transfer[] =>
  mergeTransfers(
    places.map((p) => ({
      origin: 'code',
      scope: of,
      fieldId,
      category,
      sink,
      recipient,
      place: p,
    })),
  );

const rules = (body = '', revision = '1') => {
  const text = `version: 1\nrevision: '${revision}'\norganization: wisla\nproject: sklep\naiRecipients: [asystent]\n${body}`;
  const policy = parseChangePolicy(text);
  return { policy, ref: policyRef(policy, text) };
};
const NO_AI = `prohibitions:
  - id: kontakt-nie-do-ai
    categories: [contact, government_id]
    sinks: [ai]
    reason: Klient nie zgadza się na wysyłanie danych klientów do modeli.
`;
const exception = (more: string) => `exceptions:
  - rule: kontakt-nie-do-ai
    field: users.telefon
    owner: IOD
    reason: pilotaż z umową powierzenia
${more}`;
const VALID = exception('    recipient: asystent\n    expiresOn: 2027-01-31\n');

interface Side {
  fields?: DataMapField[];
  answers?: Record<string, object>;
  transfers?: Transfer[];
  rules?: ReturnType<typeof rules> | undefined;
}
function compare(base: Side, head: Side, more: object = {}): ChangeReview {
  const [a, b] = [base, head].map((s) => snap(s.fields ?? [email, phone], s.answers)) as [
    ReviewSnapshot,
    ReviewSnapshot,
  ];
  const all = (s: Side, v: ReviewSnapshot) => [
    ...transfersFromSchema(v, scope),
    ...(s.transfers ?? []),
  ];
  return reviewRevisions({
    scope,
    comparedWith: { label: 'main' },
    base: { snapshot: a, transfers: all(base, a) },
    head: { snapshot: b, transfers: all(head, b) },
    findings: reviewChanges(a, b, { today }),
    accepted: base.rules,
    proposed: 'rules' in head ? head.rules : base.rules,
    today,
    ...more,
  });
}
const brief = (r: ChangeReview) => r.items.map((i) => `${i.decision} ${i.kind} ${i.fieldId}`);

describe('kinds of change', () => {
  it('a new recipient with the same schema is found', () => {
    const r = compare({}, { transfers: path('users.telefon', 'external', 'kurier') });
    expect(brief(r)).toEqual(['review new-recipient users.telefon']);
    expect(r.ok).toBe(true); // nobody forbade it: it is a question
  });

  it('an AI recipient is named as one, also when only the policy of fields declares it', () => {
    const inCode = compare(
      { rules: rules() },
      { transfers: path('users.telefon', 'external', 'Asystent') },
    );
    expect(brief(inCode)).toEqual(['review new-ai-transfer users.telefon']);
    const declared = compare(
      { rules: rules(), answers: {} },
      { answers: { 'users.telefon': { recipients: ['asystent'] } } },
    );
    expect(brief(declared)).toEqual(['review new-ai-transfer users.telefon']);
  });

  it('another recipient instead of the old one says which was before', () => {
    const r = compare(
      { transfers: path('users.telefon', 'external', 'kurier') },
      { transfers: path('users.telefon', 'external', 'inna-firma') },
    );
    expect(r.items.map((i) => [i.kind, i.before, i.after])).toEqual([
      ['new-recipient', 'kurier', 'inna-firma'],
      ['path-removed', 'kurier', undefined],
    ]);
  });

  it('masking that is gone is found, also when the same field was open elsewhere', () => {
    const hidden = place('src/a.ts', { protection: 'masked' });
    const gone = compare(
      { transfers: path('users.telefon', 'log', undefined, [hidden]) },
      { transfers: path('users.telefon', 'log') },
    );
    expect(brief(gone)).toEqual(['review masking-removed users.telefon']);
    const beside = compare(
      { transfers: path('users.telefon', 'log', undefined, [hidden, place('src/b.ts')]) },
      { transfers: path('users.telefon', 'log', undefined, [place(), place('src/b.ts')]) },
    );
    expect(brief(beside)).toEqual(['review masking-removed users.telefon']);
  });

  it('code moved to another file is no new path, and a shifted line is nothing', () => {
    const was = path('users.telefon', 'external', 'kurier');
    const moved = compare(
      { transfers: was },
      { transfers: path('users.telefon', 'external', 'kurier', [place('src/new.ts')]) },
    );
    expect(brief(moved)).toEqual(['show moved users.telefon']);
    const shifted = path('users.telefon', 'external', 'kurier', [place('src/a.ts', { line: 90 })]);
    expect(compare({ transfers: was }, { transfers: shifted }).items).toEqual([]);
  });

  it('a renamed field keeps its old paths and is asked about once', () => {
    const now = field('users.numer_telefonu');
    const r = compare(
      { transfers: path('users.telefon', 'log') },
      { fields: [email, now], transfers: path('users.numer_telefonu', 'log') },
    );
    expect(brief(r)).toEqual(['review renamed users.numer_telefonu']);
  });

  it('a new field in an object that already went out has a new way out', () => {
    const whole = path('users.*', 'external', 'asystent');
    const r = compare(
      { rules: rules(NO_AI), transfers: whole },
      { fields: [email, phone, pesel], transfers: whole },
    );
    expect(brief(r)).toContain('review new-ai-transfer users.pesel');
  });

  it('a changed retention answer and a changed rule are both seen', () => {
    const answer = (retention: string) => ({
      'users.telefon': { purpose: 'dostawa', owner: 'sklep', retention },
    });
    expect(brief(compare({ answers: answer('rok') }, { answers: answer('10 lat') }))).toEqual([
      'review retention-changed users.telefon',
    ]);
    const side = (digest: string) => ({
      snapshot: snap([email]),
      transfers: [],
      retention: {
        file: 'retencja/reguly.yaml',
        rules: { FV: { digest, columns: ['invoices.nip'] } },
      },
    });
    const r = compare({}, {}, { base: side('a'), head: side('b') });
    expect(brief(r)).toEqual(['review retention-changed invoices.nip']);
  });

  it('a decided field is no question any more; „nie ustalono” stays one', () => {
    const head = (purpose: string) => ({
      fields: [email, phone, pesel],
      answers: { 'users.pesel': { purpose, owner: 'sklep' } },
    });
    expect(brief(compare({ answers: {} }, head('umowa')))).toEqual([
      'show new-field-decided users.pesel',
    ]);
    expect(brief(compare({ answers: {} }, head('nie ustalono')))).toEqual([
      'review new-field users.pesel',
    ]);
  });
});

describe('what was there before', () => {
  it('is counted, not listed as new, and does not block', () => {
    const transfers = path('users.telefon', 'external', 'asystent');
    const r = compare({ rules: rules(NO_AI), transfers }, { transfers });
    expect(r.items).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.history.transfers).toBe(1);
    expect(r.history.problems.map((i) => i.because)).toEqual(['kontakt-nie-do-ai']);
    expect(renderChangeMarkdown(r)).toContain('Było już wcześniej');
  });
});

describe('a ban of the client', () => {
  const sent = path('users.telefon', 'external', 'asystent');

  it('blocks, and a ban with no file blocks nothing', () => {
    const r = compare({ rules: rules(NO_AI) }, { transfers: sent });
    expect(r.ok).toBe(false);
    expect(r.items[0]).toMatchObject({ decision: 'block', because: 'kontakt-nie-do-ai' });
    expect(compare({ rules: undefined }, { transfers: sent }).ok).toBe(true);
  });

  it('works the same for a recipient that only the schema side declares', () => {
    const r = compare(
      { rules: rules(NO_AI), answers: {} },
      {
        answers: {
          'users.telefon': { purpose: 'dostawa', owner: 'sklep', recipients: ['asystent'] },
        },
      },
    );
    expect(r.items[0]).toMatchObject({ decision: 'block', because: 'kontakt-nie-do-ai' });
  });

  it('asks a person where the code does not say who receives it', () => {
    const r = compare({ rules: rules(NO_AI) }, { transfers: path('users.telefon', 'unknown') });
    expect(r.items[0]).toMatchObject({ decision: 'review', because: 'new-path' });
    expect(r.ok).toBe(true);
  });

  it('without a target forbids the field itself', () => {
    const ban = rules(
      'prohibitions:\n  - id: bez-pesel\n    categories: [government_id]\n    reason: nie zbieramy\n',
    );
    const answers = { 'users.pesel': { purpose: 'dostawa', owner: 'sklep' } };
    const r = compare({ rules: ban, answers: {} }, { fields: [email, phone, pesel], answers });
    expect(r.items[0]).toMatchObject({ decision: 'block', because: 'bez-pesel' });
  });
});

describe('exceptions', () => {
  const sent = path('users.telefon', 'external', 'asystent');

  it('let through until the last day, and the rule is back on the next one', () => {
    const on = (day: string) =>
      compare({ rules: rules(NO_AI + VALID) }, { transfers: sent }, { today: day });
    expect(on('2027-01-31').items[0]).toMatchObject({ decision: 'show' });
    expect(on('2027-01-31').ok).toBe(true);
    const after = on('2027-02-01');
    expect(after.items[0]).toMatchObject({ decision: 'block' });
    expect(after.ok).toBe(false);
    expect(renderChangeText(after)).toContain('wyjątek skończył się 2027-01-31');
  });

  it('that are over block also a path that was merged under them', () => {
    const side = { rules: rules(NO_AI + VALID), transfers: sent };
    expect(compare(side, side, { today: '2027-01-31' }).ok).toBe(true);
    const r = compare(side, side, { today: '2027-02-01' });
    expect(brief(r)).toEqual(['block exception-ended users.telefon']);
    expect(r.ok).toBe(false);
  });

  it('can be renewed by a change of its own, not together with new code', () => {
    const was = { rules: rules(NO_AI + VALID), transfers: sent };
    const renewed = rules(NO_AI + VALID.replace('2027-01-31', '2027-06-30'), '2');
    const day = { today: '2027-02-01' };
    const alone = compare(was, { rules: renewed, transfers: sent }, day);
    expect(brief(alone)).toEqual([
      'review control-changed exception:kontakt-nie-do-ai:users.telefon:asystent',
    ]);
    expect(alone.ok).toBe(true);
    const withCode = compare(
      was,
      { rules: renewed, transfers: [...sent, ...path('users.email', 'log')] },
      day,
    );
    expect(withCode.ok).toBe(false);
    expect(brief(withCode)).toContain('block exception-ended users.telefon');
  });

  it('never cover another recipient or another field', () => {
    const one = rules(NO_AI + VALID);
    const two = { ...one, policy: { ...one.policy, aiRecipients: ['asystent', 'inny-model'] } };
    const r = compare(
      { rules: two },
      {
        transfers: [
          ...sent,
          ...path('users.telefon', 'external', 'inny-model'),
          ...path('users.email', 'external', 'asystent'),
        ],
      },
    );
    expect(r.items.map((i) => [i.decision, i.fieldId, i.recipient])).toEqual([
      ['block', 'users.email', 'asystent'],
      ['block', 'users.telefon', 'inny-model'],
      ['show', 'users.telefon', 'asystent'],
    ]);
  });

  it('for a ban do not lift a general block of the same client', () => {
    const strict = rules(`decisions:\n  new-ai-transfer: zablokuj\n${NO_AI}${VALID}`);
    const r = compare({ rules: strict }, { transfers: sent });
    expect(r.items[0]).toMatchObject({ decision: 'block', because: 'new-ai-transfer' });
  });

  it('name the recipient, an owner, a reason and a day, or are refused', () => {
    expect(() => rules(NO_AI + exception('    expiresOn: 2027-01-31\n'))).toThrow(
      /recipient: is required/,
    );
    for (const gone of [
      'owner: IOD',
      'reason: pilotaż z umową powierzenia',
      'expiresOn: 2027-01-31',
    ])
      expect(() => rules(NO_AI + VALID.replace(`    ${gone}\n`, ''))).toThrow(/is required/);
    expect(() =>
      rules(NO_AI + VALID.replace('rule: kontakt-nie-do-ai', 'rule: literowka')),
    ).toThrow(/no prohibition is called so/);
    expect(() =>
      rules(NO_AI + VALID.replace('rule: kontakt-nie-do-ai', 'rule: control-changed')),
    ).toThrow(/cannot be excepted/);
  });
});

describe('rules edited in the pull request', () => {
  const sent = path('users.telefon', 'external', 'asystent');
  const was = rules(NO_AI);

  it('do not silence the check: deleted file, deleted ban, own exception, AI name taken away', () => {
    const noName = rules(NO_AI, '2');
    const edits = {
      'file deleted': undefined,
      'ban deleted': rules('', '2'),
      'own exception': rules(NO_AI + VALID, '2'),
      'ai name deleted': { ...noName, policy: { ...noName.policy, aiRecipients: [] } },
      'field taken out': rules(NO_AI.replace('contact, ', ''), '2'),
    };
    for (const [name, now] of Object.entries(edits)) {
      const r = compare({ rules: was }, { rules: now, transfers: sent });
      expect(r.ok, name).toBe(false);
      const item = r.items.find((i) => i.kind === 'new-ai-transfer');
      expect(item?.accepted.decision, name).toBe('block');
      // both are shown, and so is the edit
      if (name !== 'ai name deleted') expect(item?.proposed.decision, name).not.toBe('block');
      expect(
        r.items.some((i) => i.kind === 'control-changed'),
        name,
      ).toBe(true);
      expect(renderChangeMarkdown(r), name).toContain('Liczy się surowsza decyzja z obu');
    }
  });

  it('work at once when they are stricter', () => {
    const r = compare({ rules: rules() }, { rules: rules(NO_AI, '2'), transfers: sent });
    expect(r.ok).toBe(false);
    expect(r.items.find((i) => i.kind === 'new-ai-transfer')?.proposed.decision).toBe('block');
  });

  it('of another client are refused', () => {
    const text = `version: 1\nrevision: '9'\norganization: odra\nproject: sklep\n`;
    const policy = parseChangePolicy(text);
    const r = compare({ rules: was }, { rules: { policy, ref: policyRef(policy, text) } });
    expect(r.ok).toBe(false);
    expect(renderChangeText(r)).toContain('zasady innego klienta');
  });

  it('with the old label are pointed out', () => {
    expect(compare({ rules: was }, { rules: rules('') }).notes.join()).toContain('revision');
    expect(compare({ rules: was }, { rules: rules('', '2') }).notes).toEqual([]);
  });
});

describe('two clients with the same tables', () => {
  it('have different ids, so the history of one is not the history of the other', () => {
    const mine = path('users.telefon', 'external', 'asystent');
    const theirs = path('users.telefon', 'external', 'asystent', [place()], 'contact', {
      organization: 'odra',
      project: 'sklep',
    });
    expect(mine[0]?.id).not.toBe(theirs[0]?.id);
    const r = compare({ rules: rules(NO_AI), transfers: theirs }, { transfers: mine });
    expect(r.ok).toBe(false);
  });
});

describe('transfersFromFlows', () => {
  const finding = (
    more: Partial<FlowFinding['sink']>,
    limits: FlowFinding['limits'] = [],
  ): FlowFinding => ({
    source: {
      fieldId: 'users.telefon',
      category: 'contact',
      basis: 'configuration',
      location: { file: 'a.ts', line: 1 },
    },
    steps: [],
    sink: {
      kind: 'http',
      recipient: 'external_service',
      location: { file: 'a.ts', line: 2 },
      ...more,
    },
    certainty: limits.length > 0 ? 'uncertain' : 'followed',
    limits,
  });

  it('keeps the recipient, what may hide the value and what is not known', () => {
    const out = transfersFromFlows(
      [
        finding({ recipientName: 'kurier' }),
        finding({ kind: 'logger', recipient: 'application_log' }, ['possibly_masked']),
        finding({ recipient: 'unknown' }, ['dynamic_target']),
      ],
      scope,
      { version: 1, fields: [phone] },
    );
    expect(
      out.map((t) => [t.sink, t.recipient, t.places[0]?.protection, t.places[0]?.certain]).sort(),
    ).toEqual([
      ['external', 'kurier', 'none', true],
      ['log', undefined, 'unclear', false],
      ['unknown', undefined, 'none', false],
    ]);
  });
});

describe('transfersFromPaths (format version 2)', () => {
  const finding = (
    kind: PathFindingV2['sink']['kind'],
    recipient: { name: string; kind: string },
    more: Partial<PathFindingV2> = {},
  ): PathFindingV2 => ({
    kind: 'possible_path',
    source: { entity: 'users', field: 'telefon', category: 'contact' },
    transformations: [],
    sink: { kind, recipient, location: { file: 'a.ts', line: 3 } },
    alsoAt: [],
    certainty: 'followed',
    ...more,
  });
  const openai = finding('ai', { name: 'openai', kind: 'ai_service' });

  it('a ban on AI holds although the client has not named this service', () => {
    const r = compare({ rules: rules(NO_AI) }, { transfers: transfersFromPaths([openai], scope) });
    expect(r.items[0]).toMatchObject({ kind: 'new-ai-transfer', decision: 'block' });
    const doubt = { ...openai, certainty: 'needs_review' as const };
    expect(
      compare({ rules: rules(NO_AI) }, { transfers: transfersFromPaths([doubt], scope) }).items[0],
    ).toMatchObject({ decision: 'review' });
  });

  it('a question that a change turns into a followed path is new, and not the other way round', () => {
    const doubt = transfersFromPaths([{ ...openai, certainty: 'needs_review' }], scope);
    const sure = transfersFromPaths([openai], scope);
    const became = compare({ transfers: doubt, rules: rules(NO_AI) }, { transfers: sure });
    expect(brief(became)).toEqual(['block new-ai-transfer users.telefon']);
    for (const [before, now] of [
      [sure, doubt],
      [sure, sure],
      [doubt, doubt],
    ] as const)
      expect(
        brief(compare({ transfers: [...before], rules: rules(NO_AI) }, { transfers: [...now] })),
      ).toEqual([]);
  });

  describe('a field that several tables have', () => {
    const ban = (...fields: string[]) =>
      rules(
        `prohibitions:\n  - id: bez-ai\n    fields: [${fields.join(', ')}]\n    sinks: [ai]\n    reason: umowa\n`,
      );
    const of = (more: Partial<PathFindingV2['source']>): Transfer[] =>
      transfersFromPaths(
        [{ ...openai, source: { ...openai.source, model: 'User', ...more } }],
        scope,
      );
    const both = {
      fieldIds: ['app.users.telefon', 'auth.users.telefon'],
      severalTables: true as const,
    };

    it('one id is that field, by its full name', () => {
      expect(of({ fieldIds: ['auth.users.telefon'] }).map((t) => [t.fieldId, t.maybe])).toEqual([
        ['auth.users.telefon', undefined],
      ]);
    });

    it('a ban on one of them: nobody knows, the result is not complete and says how to settle it', () => {
      const r = compare({ rules: ban('auth.users.telefon') }, { transfers: of(both) });
      // one entry for each table, so that an exception can settle one of them
      expect(brief(r)).toEqual([
        'review new-ai-transfer app.users.telefon',
        'review new-ai-transfer auth.users.telefon',
      ]);
      expect([r.decision, r.ok, r.complete]).toEqual(['review', false, false]);
      expect(r.gaps).toEqual([
        expect.stringMatching(
          /może łamać zakaz klienta: zakaz „bez-ai” dotyczy auth\.users\.telefon.*kod nie mówi.*flows\.models: User: auth\.users\./,
        ),
      ]);
    });

    it('a ban on all of them blocks, a ban on none of them is silent', () => {
      const all = compare({ rules: ban(...both.fieldIds) }, { transfers: of(both) });
      expect([all.decision, all.gaps]).toEqual(['block', []]);
      const none = compare({ rules: ban('crm.klient.telefon') }, { transfers: of(both) });
      expect([none.decision, none.gaps]).toEqual(['review', []]);
    });

    it('the table named in the settings settles it', () => {
      const r = compare(
        { rules: ban('auth.users.telefon') },
        { transfers: of({ fieldIds: ['app.users.telefon'] }) },
      );
      expect([r.decision, r.gaps]).toEqual(['review', []]);
    });
  });

  it('keeps masking, further places and an address that nobody has named', () => {
    const log = { name: 'logger', kind: 'application_log' };
    const masked = finding('log', log, { transformations: [{ kind: 'mask' }] });
    const r = compare(
      { transfers: transfersFromPaths([masked], scope) },
      { transfers: transfersFromPaths([finding('log', log)], scope) },
    );
    expect(brief(r)).toEqual(['review masking-removed users.telefon']);
    const [t] = transfersFromPaths(
      [
        finding(
          'http',
          { name: 'X_URL', kind: 'unnamed' },
          { alsoAt: [{ file: 'b.ts', line: 1 }] },
        ),
      ],
      scope,
    );
    expect([t?.sink, t?.recipient, t?.places.length]).toEqual(['unknown', 'X_URL', 2]);
  });
});

describe('every output format', () => {
  const review = () =>
    compare(
      { rules: rules(NO_AI) },
      {
        fields: [email, phone, pesel],
        transfers: [
          ...path('users.telefon', 'external', 'asystent'),
          ...path('users.email', 'log'),
        ],
      },
      { gaps: ['Nie odczytano pliku schematu: db/3.sql'] },
    );

  it('carries the same items with the same decisions', () => {
    const r = review();
    expect(r.items).toHaveLength(3);
    const github = changeToGithub(r)
      .split('\n')
      .filter((l) => l.startsWith('::'));
    const gitlab = changeToGitlab(r);
    const sarif = (
      changeToSarif(r).runs[0] as {
        results: { level: string; message: { text: string }; partialFingerprints: object }[];
      }
    ).results;
    const level = {
      block: ['error', 'blocker', 'error'],
      review: ['warning', 'major', 'warning'],
      show: ['notice', 'info', 'note'],
    };
    // the gap first, then the items in one order
    expect([github.length, gitlab.length, sarif.length]).toEqual([4, 4, 4]);
    expect([github[0]?.slice(0, 8), gitlab[0]?.severity, sarif[0]?.level]).toEqual([
      '::error ',
      'blocker',
      'error',
    ]);
    r.items.forEach((item, i) => {
      const [gh, gl, sa] = [github[i + 1] ?? '', gitlab[i + 1], sarif[i + 1]];
      expect([/^::(\w+)/.exec(gh)?.[1], gl?.severity, sa?.level]).toEqual(level[item.decision]);
      expect(gh.endsWith(gl?.description ?? '?')).toBe(true);
      expect(sa?.message.text).toBe(gl?.description);
      expect(sa?.partialFingerprints).toEqual({ 'stonekeepChange/v1': gl?.fingerprint });
    });
  });

  it('cannot be rewritten by a name from the project', () => {
    const evil = 'users.a\n::error::x|`<img src=x>`](http://zlo.example)';
    const r = compare({}, { transfers: path(evil, 'external', 'kurier`|\n# x') });
    expect(
      changeToGithub(r)
        .split('\n')
        .filter((l) => l.startsWith('::')),
    ).toHaveLength(1);
    const rows = renderChangeMarkdown(r)
      .split('\n')
      .filter((l) => l.startsWith('| wymagaj'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.match(/(?<!\\)\|/g)).toHaveLength(5);
  });

  it('never calls an incomplete comparison fine, and says what a finding does not prove', () => {
    const r = compare({}, {}, { gaps: ['Nie odczytano żadnego schematu bazy danych'] });
    expect(r.ok).toBe(false);
    for (const text of [renderChangeMarkdown(r), renderChangeText(r)]) {
      expect(text).toContain('porównanie jest niepełne');
      expect(text).not.toContain('Bez zmian');
      expect(text).toContain('nie dowodzi, że dane są już zbierane');
      expect(text).toContain('nie wskazuje podstawy prawnej');
    }
  });
});

describe('parseChangePolicy', () => {
  it('reads the decisions in Polish and in English', () => {
    const { policy } = rules(
      'decisions:\n  new-field: zablokuj\n  new-recipient: wymagaj przeglądu\n  new-path: show\n',
    );
    expect(policy.decisions).toEqual({
      'new-field': 'block',
      'new-recipient': 'review',
      'new-path': 'show',
    });
  });

  it('refuses what a reviewer could misread, without quoting the file', () => {
    const bad = {
      'unknown key': 'zakazy: []\n',
      'a ban on nothing in particular': 'prohibitions:\n  - id: a\n    reason: r\n',
      alias: 'prohibitions:\n  - &a\n    id: a\n    fields: [x.y]\n    reason: r\n  - *a\n',
      'a typo in a decision': 'decisions:\n  new-field: blokuj-sekret\n',
      'two bans with one id': `${NO_AI}${NO_AI.replace('prohibitions:\n', '')}`,
    };
    for (const [name, body] of Object.entries(bad))
      expect(() => rules(body), name).toThrow(/Invalid rules/);
    expect(() => rules(bad['a typo in a decision'])).not.toThrow(/sekret/);
    expect(() => parseChangePolicy('')).toThrow(/Invalid rules/);
  });
});
