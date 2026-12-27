/** One version of the rules looks at one change. Pure. */
import { LOG_RECIPIENT } from './policy-file.js';
import { recipientKey } from './transfers.js';
import {
  DEFAULT_DECISIONS,
  GRAVE_CATEGORIES,
  stricter,
  type ChangeItem,
  type ChangePolicy,
  type DecidableKind,
  type Decision,
  type Prohibition,
  type Verdict,
} from './types.js';

export type Subject = Pick<
  ChangeItem,
  | 'kind'
  | 'fieldId'
  | 'maybe'
  | 'model'
  | 'likely'
  | 'graveByName'
  | 'untyped'
  | 'unassessed'
  | 'category'
  | 'sink'
  | 'ai'
  | 'recipient'
  | 'certain'
  | 'isPlain'
> & {
  /** `code`: a way that was found in the code. Without it the subject is a recipient somebody wrote down. */
  origin?: ChangeItem['origin'] | undefined;
  /** Constants with the address of `recipient`: a ban can name them too. */
  aliases?: readonly string[] | undefined;
  /** For `users.*`: categories of the fields of that object. */
  categories?: readonly string[];
  /** For `users.*`: ids of the fields of that object, in every schema that has the table. */
  members?: readonly string[] | undefined;
  /** Ids of the fields that a name in the rules may mean. */
  meantBy?: ((name: string) => readonly string[]) | undefined;
  /** The answers for this field (`stonekeep.policy.yaml`) name this recipient, with a purpose and an owner. */
  answered?: true | undefined;
};

/** Kinds that bring data somewhere it was not. A ban is about these and not about what goes away. */
const BANNED_KINDS: ReadonlySet<string> = new Set([
  'new-field',
  'new-field-decided',
  'new-recipient',
  'new-ai-transfer',
  'new-path',
  'new-place',
  'masking-removed',
  'renamed',
]);

const names = (ban: Prohibition, s: Subject, id: string): boolean =>
  ban.fields.includes(id) ||
  // a short name that fits fields of two schemas forbids both: a ban must not get lost
  ban.fields.some((f) => s.meantBy?.(f).includes(id) === true);

/**
 * Does the ban speak about this field and this way? `maybe`: nobody can tell from the code.
 * `which`: nobody can tell which table it is, and the ban is about one of them.
 */
function matches(ban: Prohibition, s: Subject): 'yes' | 'maybe' | 'which' | 'no' {
  if (!BANNED_KINDS.has(s.kind)) return 'no';
  const whole = s.fieldId.endsWith('.*') ? s.fieldId.slice(0, -1) : undefined;
  const means = (name: string): readonly string[] => s.meantBy?.(name) ?? [];
  const byName = names(ban, s, s.fieldId);
  const field = byName || (s.category !== undefined && ban.categories.includes(s.category));
  const inside =
    whole !== undefined &&
    (ban.fields.some(
      (f) => f.startsWith(whole) || means(f).some((id) => s.members?.includes(id) === true),
    ) ||
      (s.categories ?? []).some((c) => ban.categories.includes(c)));
  if (!field && !inside) return 'no';
  const anywhere = ban.sinks.length + ban.recipients.length === 0;
  if (!anywhere) {
    if (s.sink === undefined) return 'no'; // the field itself is allowed, only its way is not
    const there =
      ban.sinks.some((k) => (k === 'ai' ? s.ai === true : k === s.sink)) ||
      ban.recipients.some((r) =>
        [s.recipient, ...(s.aliases ?? [])].some((x) => recipientKey(r) === recipientKey(x)),
      );
    // an address that is made at run time may be the forbidden one
    if (!there) return s.sink === 'unknown' ? 'maybe' : 'no';
  }
  // the value has no type: its name alone must not stop a change, and must not let it pass either
  if (s.likely === true || (s.untyped === true && s.certain === false)) return 'which';
  const isOneOfThem = byName && s.maybe?.every((id) => names(ban, s, id)) === false;
  if (isOneOfThem && (s.category === undefined || !ban.categories.includes(s.category)))
    return 'which';
  return field && s.certain !== false ? 'yes' : 'maybe';
}

/** An exception is for one field. A short name that fits several excuses none of them. */
function exempts(name: string, s: Subject): boolean {
  const ids = s.meantBy?.(name) ?? [];
  return ids.length > 0 ? ids.length === 1 && ids[0] === s.fieldId : name === s.fieldId;
}

const receiver = (s: Subject): string =>
  s.sink === 'log' ? LOG_RECIPIENT : recipientKey(s.recipient);

/**
 * A new recipient of grave data whose whole way the code shows, when the client has decided nothing about
 * new recipients. A guessed table (unless the name alone says the same grave category), a part of the way that could not be read and a service of the company
 * itself only ask, as a ban does.
 */
const isGrave = (s: Subject, policy: ChangePolicy | undefined): boolean =>
  (s.kind === 'new-recipient' || s.kind === 'new-ai-transfer') &&
  // a way that was found in the code: a recipient that somebody wrote into the answers is a decision in the making
  s.origin === 'code' &&
  policy?.decisions[s.kind] === undefined &&
  s.category !== undefined &&
  GRAVE_CATEGORIES.has(s.category) &&
  s.sink !== 'own' &&
  s.sink !== 'unknown' &&
  s.certain !== false &&
  (s.likely !== true || s.graveByName === true) &&
  s.untyped !== true &&
  s.unassessed !== true &&
  s.isPlain !== true &&
  s.answered !== true;

export function verdictOf(s: Subject, policy: ChangePolicy | undefined, today: string): Verdict {
  const kind = s.kind as DecidableKind;
  const grave = isGrave(s, policy);
  const rules: { rule: string; decision: Decision; unsettled?: string[] }[] = [
    {
      rule: kind,
      // a connection without data of a person is worth a line and no question, unless the client asks for one
      decision:
        policy?.decisions[kind] ??
        (s.isPlain === true ? 'show' : grave ? 'block' : DEFAULT_DECISIONS[kind]),
    },
    ...(policy?.prohibitions ?? []).flatMap((ban) => {
      const m = matches(ban, s);
      return m === 'no'
        ? []
        : [
            {
              rule: ban.id,
              decision: m === 'yes' ? ('block' as const) : ('review' as const),
              ...(m === 'which' && {
                unsettled:
                  s.likely || s.untyped
                    ? [s.fieldId]
                    : (s.maybe?.filter((id) => names(ban, s, id)) ?? []),
              }),
            },
          ];
    }),
  ];
  // nobody knows what is in the field, so a general rule about new ways can only ask. A ban still stops it.
  if (s.unassessed === true)
    for (const r of rules) if (r.rule === kind && r.decision === 'block') r.decision = 'review';
  const verdicts = rules.map(({ rule, decision, unsettled }): Verdict => {
    const [last] = (policy?.exceptions ?? [])
      .filter(
        (e) =>
          e.rule === rule &&
          exempts(e.field, s) &&
          // both ways: an exception for the field says nothing about a recipient and the reverse
          recipientKey(e.recipient) === receiver(s) &&
          s.sink !== 'unknown',
      )
      .sort((a, b) => (a.expiresOn < b.expiresOn ? 1 : -1));
    const valid = last !== undefined && last.expiresOn >= today;
    return {
      decision: valid ? 'show' : decision,
      because: rule,
      ...(grave && rule === kind && !valid && { grave: true as const }),
      ...(unsettled && !valid && { unsettled }),
      ...(last && {
        exception: { ...last, state: valid ? ('valid' as const) : ('ended' as const) },
      }),
    };
  });
  // Somebody has answered for exactly this field and recipient, so the general question is answered
  // too. A general "zablokuj" is another rule of the client and stays.
  const settled = verdicts.some((v) => v.because !== kind && v.exception?.state === 'valid');
  // bans that nobody can decide about from the code: the reader hears of them whatever the reason is
  const mayBreak = verdicts
    .filter((v) => v.because !== kind && v.decision === 'review')
    .map((v) => v.because);
  const result = verdicts
    .filter((v) => !(settled && v.because === kind && v.decision === 'review'))
    .reduce((a, b) =>
      a.decision === b.decision
        ? // a ban says more than the general question about the same change, and more than our own stop
          a.unsettled === undefined &&
          (b.unsettled !== undefined ||
            (a.grave === true && b.grave !== true) ||
            (a.exception === undefined && b.exception !== undefined))
          ? b
          : a
        : stricter(a.decision, b.decision) === a.decision
          ? a
          : b,
    );
  return result.decision === 'review' && mayBreak.length > 0 ? { ...result, mayBreak } : result;
}
