/**
 * `stonekeep.change-policy.yaml`: what the client wants to happen with each kind of change.
 *
 * A file of its own. `stonekeep.policy.yaml` holds answers about fields and is read by released
 * versions that refuse keys they do not know.
 */
import { createHash } from 'node:crypto';
import { LineCounter, isAlias, parseDocument, visit } from 'yaml';
import { z } from 'zod';
import { StonekeepError } from '../errors.js';
import { saysNothing } from '../review-types.js';
import { categorySchema } from '../rules.js';
import {
  CHANGE_KINDS,
  DECIDABLE_KINDS,
  DECISIONS,
  SINKS,
  type ChangePolicy,
  type DecidableKind,
  type Decision,
  type PolicyRef,
} from './types.js';

export const CHANGE_POLICY_FILENAME = 'stonekeep.change-policy.yaml';

const MAX_BYTES = 512 * 1024;
export const DECISION_PL: Readonly<Record<Decision, string>> = {
  show: 'pokaż',
  review: 'wymagaj przeglądu',
  block: 'zablokuj',
};
const DECISION_OF = new Map<string, Decision>([
  ...DECISIONS.map((d) => [d, d] as const),
  ...DECISIONS.map((d) => [DECISION_PL[d], d] as const),
]);

const UNSAFE = /[\p{Cc}\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u;
const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'must not be empty')
    .max(max, `must have at most ${max} characters`)
    .refine((v) => !UNSAFE.test(v), 'must be one line without control characters')
    .refine((v) => !/[^\s@]@[^\s@]/.test(v), 'must not contain an e-mail address: name a role');
/** Who answers and why: `-` or `TODO` is neither. */
const said = (max: number) =>
  line(max).refine((v) => !saysNothing(v), 'must say who or why, not a sign or "nie ustalono"');
const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, 'must be lowercase words joined by "-"');
const day = z
  .string()
  .regex(/^20\d{2}-\d{2}-\d{2}$/, 'must be a date written as YYYY-MM-DD, before 2100')
  .refine((v) => {
    const t = Date.parse(`${v}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().startsWith(v);
  }, 'must be a date of the calendar');
const decision = z.string().transform((raw, ctx): Decision => {
  const found = DECISION_OF.get(raw.trim().toLowerCase().replace(/\s+/g, ' '));
  if (found) return found;
  ctx.addIssue({
    code: z.ZodIssueCode.custom,
    message: `must be one of: ${DECISIONS.map((d) => DECISION_PL[d]).join(', ')}`,
  });
  return z.NEVER;
});

const schema = z
  .object({
    version: z.literal(1),
    revision: line(60),
    organization: id.optional(),
    project: id.optional(),
    setBy: line(120).optional(),
    aiRecipients: z.array(line(80)).default([]),
    decisions: z
      .record(z.enum(DECIDABLE_KINDS as [DecidableKind, ...DecidableKind[]]), decision)
      .default({}),
    prohibitions: z
      .array(
        z
          .object({
            id,
            categories: z.array(categorySchema).default([]),
            fields: z.array(line(300)).default([]),
            sinks: z.array(z.enum([...SINKS, 'ai'])).default([]),
            recipients: z.array(line(80)).default([]),
            reason: line(500),
          })
          .strict()
          .refine((p) => p.categories.length + p.fields.length > 0, {
            message: 'needs "categories" or "fields": a ban on everything is a mistake',
          })
          .refine((p) => !(CHANGE_KINDS as readonly string[]).includes(p.id), {
            message: 'the id is the name of a kind of change: choose another',
          }),
      )
      .default([]),
    exceptions: z
      .array(
        z
          .object({
            rule: z.string().min(1),
            field: line(300).optional(),
            /** Instead of `field`, for the rules about files. */
            file: line(500).optional(),
            recipient: line(80).optional(),
            owner: said(120),
            reason: said(500),
            expiresOn: day,
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

/** Nobody can be exempted from a change of the rules themselves. */
const NOT_EXCEPTED: readonly DecidableKind[] = ['control-changed', 'decision-changed', 'renamed'];
/** These are about a recipient, so an exception has to name it. */
export const ABOUT_A_RECIPIENT: ReadonlySet<string> = new Set<DecidableKind>([
  'new-recipient',
  'new-ai-transfer',
  'new-path',
  'new-place',
  'masking-removed',
  'unknown-recipient',
]);
/** These are about a file of the project, so an exception names the file and not a field. */
const ABOUT_A_FILE: ReadonlySet<string> = new Set<DecidableKind>([
  'unread-file',
  'unknown-recipient',
]);
/** The subject of a rule about files, as items and exceptions name it. */
export const fileSubject = (path: string): string =>
  `file:${path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')}`;

/** How an exception names the log of the application, which has no name of its own. */
export const LOG_RECIPIENT = 'log';

/**
 * Parse the rules. Errors name the place and what is expected there, never what was written: the log
 * of a failed check is often public.
 */
export function parseChangePolicy(
  text: string,
  source: string = CHANGE_POLICY_FILENAME,
): ChangePolicy {
  const refuse = (problems: readonly string[]): never => {
    throw new StonekeepError(
      'CONFIG',
      `Invalid rules in ${source}:\n${[...new Set(problems)]
        .slice(0, 20)
        .map((p) => `  - ${p}`)
        .join('\n')}`,
    );
  };
  if (Buffer.byteLength(text) > MAX_BYTES) refuse([`the file is larger than ${MAX_BYTES} bytes`]);
  const counter = new LineCounter();
  let raw: unknown;
  try {
    const doc = parseDocument(text, {
      schema: 'core', // dates stay text, `no` is not false
      stringKeys: true,
      uniqueKeys: true,
      prettyErrors: false,
      logLevel: 'error',
      lineCounter: counter,
    });
    if (doc.errors.length > 0)
      refuse(
        doc.errors.map(
          (e) => `line ${Math.max(1, counter.linePos(e.pos[0]).line)}: invalid YAML (${e.code})`,
        ),
      );
    // an alias can make a rule mean something else than the reviewer sees in the diff
    const traps: unknown[] = [];
    visit(doc, (_key, node) => {
      if (isAlias(node) || (node as { anchor?: string } | null)?.anchor !== undefined)
        traps.push(node);
    });
    if (traps.length > 0) refuse(['YAML anchors and aliases are not allowed: write the value out']);
    raw = doc.toJS();
  } catch (error) {
    if (error instanceof StonekeepError) throw error;
    refuse(['the file cannot be read as YAML']);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    return refuse(
      parsed.error.issues.map((i) => {
        const at = i.path.join('.') || 'the file';
        if (i.code === 'unrecognized_keys') return `${at}: unknown key`;
        if (i.code === 'invalid_literal') return `${at}: must be ${JSON.stringify(i.expected)}`;
        if (i.code === 'invalid_enum_value')
          return `${i.path[0] === 'decisions' ? 'decisions' : at}: must be one of: ${i.options.join(', ')}`;
        if (i.code === 'invalid_type')
          return `${at}: ${i.received === 'undefined' ? 'is required' : `expected ${i.expected}`}`;
        return `${at}: ${i.message}`;
      }),
    );
  const p = parsed.data;
  const problems: string[] = [];
  const bans = new Map(p.prohibitions.map((b) => [b.id, b]));
  if (bans.size !== p.prohibitions.length) problems.push('prohibitions: two have the same id');
  p.exceptions.forEach((e, i) => {
    const at = `exceptions.${i}`;
    const ban = bans.get(e.rule);
    const kind = (DECIDABLE_KINDS as readonly string[]).includes(e.rule);
    if (!ban && !kind)
      problems.push(`${at}.rule: no kind of change and no prohibition is called so`);
    if ((NOT_EXCEPTED as readonly string[]).includes(e.rule))
      problems.push(`${at}.rule: this kind of change cannot be excepted`);
    const aboutFile = !ban && ABOUT_A_FILE.has(e.rule);
    if (aboutFile ? e.file === undefined : e.field === undefined)
      problems.push(`${at}.${aboutFile ? 'file' : 'field'}: is required for this rule`);
    if (aboutFile ? e.field !== undefined : e.file !== undefined)
      problems.push(`${at}.${aboutFile ? 'field' : 'file'}: does not belong to this rule`);
    if (e.rule === 'unread-file' && e.recipient !== undefined)
      problems.push(`${at}.recipient: does not belong to this rule`);
    const aboutRecipient = ban
      ? ban.sinks.length + ban.recipients.length > 0
      : ABOUT_A_RECIPIENT.has(e.rule);
    if (aboutRecipient && e.recipient === undefined)
      problems.push(
        `${at}.recipient: is required here, "${LOG_RECIPIENT}" for the log. An exception never covers another recipient`,
      );
  });
  if (problems.length > 0) refuse(problems);
  return {
    version: 1,
    revision: p.revision,
    ...(p.organization !== undefined && { organization: p.organization }),
    ...(p.project !== undefined && { project: p.project }),
    ...(p.setBy !== undefined && { setBy: p.setBy }),
    aiRecipients: p.aiRecipients,
    decisions: p.decisions,
    prohibitions: p.prohibitions,
    exceptions: p.exceptions.map(({ file, field, ...e }) => ({
      ...e,
      field: file === undefined ? (field ?? '') : fileSubject(file),
    })),
  };
}

/** Which version of the rules was meant. Line ends do not matter: git may change them. */
export const policyRef = (policy: ChangePolicy, text: string): PolicyRef => ({
  revision: policy.revision,
  sha256: createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex'),
});
