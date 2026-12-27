/**
 * A service described by data instead of code: where it is, how one signs in, how one person is found,
 * copied and erased there, what stays, and which page of the documentation says so.
 *
 * The description cannot do more than the engine in `connector.ts` allows: it names requests, never code.
 * Everything is checked here, before any request: only https, only the hosts it names, only paths and
 * fields of a plain form. A description that asks for anything else is refused as a whole.
 */
import { z } from 'zod';

/** A field of an answer: `data.items`, `attributes.SMS`. No brackets, no wildcards. */
const fieldPath = z
  .string()
  .regex(/^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+)*$/, 'is not a plain field path');
const textPl = z.string().min(3).max(600);
/** `{name}` stands for a setting of the entry, for the record id or for the value searched for. */
const pathTemplate = z
  .string()
  .regex(/^\/[A-Za-z0-9_\-./{}]*$/, 'must be a path such as /v3/contacts/{id}')
  .refine((p) => !p.includes('..') && !p.includes('//'), 'must not leave the host');
const queryValue = z.union([z.string().max(200), z.number().int().nonnegative()]);
const query = z.record(z.string().regex(/^[A-Za-z0-9_.[\]-]{1,40}$/), queryValue);

const settingName = z.string().regex(/^[a-z][A-Za-z0-9]{1,30}$/);
/** One DNS label or a whole host name, as the setting says. Never a path, a port or a user. */
const SETTING_FORMS = {
  label: /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
  host: /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
  id: /^[A-Za-z0-9_-]{1,64}$/,
} as const;
export const settingForm = (form: keyof typeof SETTING_FORMS): RegExp => SETTING_FORMS[form];

/** `api.brevo.com`, or with one setting in front: `{domain}.freshdesk.com`, or the setting alone. */
const hostTemplate = z
  .string()
  .regex(
    /^(?:\{[a-z][A-Za-z0-9]{1,30}\}|(?:\{[a-z][A-Za-z0-9]{1,30}\}\.)?(?:[a-z0-9-]+\.)+[a-z]{2,63})$/,
    'must be a host name, with at most one {setting} in front',
  );

const bodyKey = z.string().regex(/^[A-Za-z0-9_.[\]-]{1,40}$/);
/** A JSON body of a search: plain values, lists and objects, four levels deep at most. */
type BodyValue = string | number | boolean | BodyValue[] | { [key: string]: BodyValue };
const bodyValue = (depth: number): z.ZodType<BodyValue> =>
  depth === 0
    ? z.union([z.string().max(200), z.number(), z.boolean()])
    : z.union([
        z.string().max(200),
        z.number(),
        z.boolean(),
        z.array(bodyValue(depth - 1)).max(20),
        z.record(bodyKey, bodyValue(depth - 1)),
      ]);
const bodyTemplate = z.record(bodyKey, bodyValue(4));

const authSchema = z.discriminatedUnion('kind', [
  /** `format` holds `{secret}` once, e.g. `Bearer {secret}`. */
  z
    .object({
      kind: z.literal('header'),
      header: z.string().regex(/^[A-Za-z][A-Za-z0-9-]{1,40}$/),
      format: z
        .string()
        .max(60)
        .refine((f) => f.split('{secret}').length === 2, 'needs {secret} exactly once'),
    })
    .strict(),
  /** HTTP Basic. With `password` the secret is the user name, as some services want it. */
  z
    .object({
      kind: z.literal('basic'),
      /** A second secret of the entry (`apiSecret`) is the password. */
      second: z.boolean().default(false),
      /** A fixed word the documentation asks for instead of a password. */
      password: z
        .string()
        .regex(/^[A-Za-z0-9]{1,20}$/)
        .optional(),
    })
    .strict(),
  /**
   * The key and a second secret are exchanged for a token, which then goes as `Authorization: Bearer`.
   * `basic`: both as HTTP Basic; `form` and `json`: both in the body, under the names in `names`.
   */
  z
    .object({
      kind: z.literal('token'),
      path: pathTemplate,
      send: z.enum(['basic', 'form', 'json']),
      names: z
        .object({ id: bodyKey, secret: bodyKey })
        .strict()
        .default({ id: 'client_id', secret: 'client_secret' }),
      /** Fixed fields of the request, e.g. `grant_type`. */
      fields: z.record(bodyKey, z.string().max(60)).default({}),
      tokenAt: fieldPath,
    })
    .strict(),
]);

const expectNotFound = z
  .object({
    status: z.literal(404),
    /** Where the documented code of "no such record" stands, and what it is. */
    codeAt: fieldPath.optional(),
    code: z.union([z.string().max(60), z.number().int()]).optional(),
    /**
     * Where the documentation shows no code: a member that its 404 always has, e.g. `message`.
     * The body has to be a JSON object with a text or a non-empty list there.
     */
    keyAt: fieldPath.optional(),
    /**
     * For a list at `keyAt`: the member that every entry of it has in the documentation, e.g.
     * `message`. Each entry has to be an object with a text there.
     */
    itemKey: bodyKey.optional(),
  })
  .strict()
  .refine((n) => n.itemKey === undefined || n.keyAt !== undefined, {
    message: 'itemKey needs keyAt',
  })
  .refine((n) => (n.codeAt === undefined) === (n.code === undefined), {
    message: 'codeAt and code go together',
  })
  .refine((n) => n.codeAt === undefined || n.keyAt === undefined, {
    message: 'codeAt or keyAt, not both',
  });

const pagingSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('page'),
      param: z.string().regex(/^[A-Za-z_]{1,20}$/),
      first: z.number().int().min(0).max(1).default(1),
      sizeParam: z.string().regex(/^[A-Za-z_]{1,20}$/),
      size: z.number().int().min(1).max(1000),
    })
    .strict(),
  z
    .object({
      kind: z.literal('offset'),
      param: z.string().regex(/^[A-Za-z_]{1,20}$/),
      sizeParam: z.string().regex(/^[A-Za-z_]{1,20}$/),
      size: z.number().int().min(1).max(1000),
    })
    .strict(),
  z
    .object({
      kind: z.literal('cursor'),
      param: z.string().regex(/^[A-Za-z_[\]]{1,20}$/),
      /** The next cursor in the answer. Missing or null ends the list. */
      nextAt: fieldPath,
      /** When `nextAt` holds a whole address of the next page: the parameter of it that is the cursor. */
      nextParam: z
        .string()
        .regex(/^[A-Za-z_[\]]{1,20}$/)
        .optional(),
      sizeParam: z.string().regex(/^[A-Za-z_[\]]{1,20}$/),
      size: z.number().int().min(1).max(1000),
    })
    .strict(),
  /**
   * The next page stands in the `Link` header of the answer (`rel="next"`). Only the parameter
   * `param` is taken from it, and only when the link leads to the same host and the same path. The
   * next request then carries that parameter and the size alone, as such services ask.
   */
  z
    .object({
      kind: z.literal('link'),
      param: z.string().regex(/^[A-Za-z_]{1,20}$/),
      sizeParam: z.string().regex(/^[A-Za-z_]{1,20}$/),
      size: z.number().int().min(1).max(1000),
    })
    .strict(),
]);

const findSchema = z
  .object({
    /** What of the person is searched for; `{value}` stands for it. Only the address so far: A match by a phone alone always ends as a question for a person. */
    by: z.enum(['email', 'phone']),
    /**
     * For a phone: the spellings the service is asked for. `plus`: +48600100200, `digits`: 48600100200,
     * `national`: 600100200. The rows are compared here by their digits, whatever the spelling.
     */
    phoneForms: z
      .array(z.enum(['plus', 'digits', 'national']))
      .min(1)
      .max(3)
      .default(['plus']),
    path: pathTemplate,
    query: query.default({}),
    /** `POST` only for a search that the service takes as a JSON body. It is sent as a read. */
    method: z.enum(['GET', 'POST']).default('GET'),
    body: bodyTemplate.optional(),
    /** Where the page and the size of a paged search go. */
    pagingIn: z.enum(['query', 'body']).default('query'),
    /** For `pagingIn: body`: the member of the body that takes them, e.g. `params`. Missing: the top. */
    pagingAt: bodyKey.optional(),
    /**
     * For `list`: the documented answer that stands for "nothing found" where the service sends no
     * empty list, e.g. a code 2 at `errors.faultCode`.
     */
    nothing: z
      .object({ at: fieldPath, code: z.union([z.string().max(60), z.number().int()]) })
      .strict()
      .optional(),
    /** `one`: the answer is the record, or the documented "not there". `list`: rows, page by page. */
    result: z.enum(['one', 'list']),
    /**
     * For `one`; for `list` only where the documentation answers 404 when nobody is found. A 404
     * says "nobody" only with the documented body (`codeAt` and `code`, or `keyAt`). Without them
     * every 404 of the search is unknown: a wrong path or a proxy answers 404 as well.
     */
    notFound: expectNotFound.optional(),
    /**
     * For `list`: where the documentation puts the number of all matches. What was read is compared
     * with it, and another number (or none) leaves the search unknown.
     */
    totalAt: fieldPath.optional(),
    /**
     * The documentation shows the number at `totalAt` but does not promise it or say what it
     * counts: it is compared when it is there, and its absence says nothing.
     */
    totalOptional: z.boolean().default(false),
    /**
     * For `list`: the documented mark of an error that may come inside a 200, e.g. `status: error`.
     * With or without it the common marks are refused as well: a member `error` or `errors` that
     * holds something, `success: false`, and a `status` that says `error` or `failed`.
     */
    fault: z
      .object({ at: fieldPath, code: z.union([z.string().max(60), z.number().int()]) })
      .strict()
      .optional(),
    /**
     * For `rowsKeyed`: the documented value that says "not found" for one key, e.g. `error:
     * contact not found`. Any other value without the record leaves the search unknown.
     */
    rowNothing: z
      .object({ at: fieldPath, code: z.union([z.string().max(60), z.number().int()]) })
      .strict()
      .optional(),
    /** For `list`: where the rows are. Missing: the answer is the array. */
    rowsAt: fieldPath.optional(),
    /**
     * For `list`: the rows are the values of an object whose keys are the addresses asked for, not
     * the elements of an array. A value without the record (`rowAt`) stands for "not found".
     */
    rowsKeyed: z.boolean().default(false),
    /** For `list`: the record inside a row, e.g. `item`. */
    rowAt: fieldPath.optional(),
    paging: pagingSchema.optional(),
    /** For `list`, in place of paging: the documentation says the answer holds every match at once. */
    complete: z.boolean().default(false),
    /** The record of `one` inside its answer, e.g. `data`. */
    at: fieldPath.optional(),
    fields: z
      .object({
        id: fieldPath,
        /** Where the address or the phone searched for stands. A field may hold a list of them. */
        value: z.array(fieldPath).min(1).max(4),
        /** Inside an element of such a list, when it is an object: `value`. */
        valueIn: fieldPath.optional(),
        /** Whole names. Each entry is one field, or two fields that make one name. */
        name: z
          .array(z.union([fieldPath, z.tuple([fieldPath, fieldPath])]))
          .max(4)
          .default([]),
        phones: z.array(fieldPath).max(4).default([]),
      })
      .strict(),
  })
  .strict()
  .superRefine((f, ctx) => {
    const uses =
      `${f.path} ${Object.values(f.query).join(' ')} ${JSON.stringify(f.body ?? {})}`.includes(
        '{value}',
      );
    if ((f.method === 'POST') !== (f.body !== undefined))
      ctx.addIssue({ code: 'custom', message: 'POST and body go together', path: ['method'] });
    if (!uses)
      ctx.addIssue({ code: 'custom', message: 'the search has to use {value}', path: ['path'] });
    if (f.result === 'one' && f.notFound === undefined)
      ctx.addIssue({ code: 'custom', message: 'needs notFound', path: ['notFound'] });
    if (f.result === 'list' && (f.paging === undefined) !== f.complete)
      ctx.addIssue({
        code: 'custom',
        message: 'a list needs paging, or complete: true when the service gives it whole',
        path: ['paging'],
      });
    if (f.rowsKeyed && (f.rowsAt === undefined || f.rowAt === undefined || f.result !== 'list'))
      ctx.addIssue({
        code: 'custom',
        message: 'rowsKeyed needs a list with rowsAt and rowAt',
        path: ['rowsKeyed'],
      });
    if (f.paging?.kind === 'link' && (f.method !== 'GET' || f.pagingIn !== 'query'))
      ctx.addIssue({
        code: 'custom',
        message: 'this paging is for a search read by GET',
        path: ['paging'],
      });
    if (f.result === 'one' && (f.paging !== undefined || f.rowsAt !== undefined))
      ctx.addIssue({ code: 'custom', message: 'one record has no rows', path: ['result'] });
  });

const readSchema = z
  .object({
    /** `{id}` is the record. */
    path: pathTemplate.refine((p) => p.includes('{id}'), 'needs {id}'),
    query: query.default({}),
    at: fieldPath.optional(),
    idAt: fieldPath,
    notFound: expectNotFound,
  })
  .strict();

const eraseSchema = z
  .object({
    method: z.enum(['DELETE', 'POST', 'PUT']),
    /** `{id}` is the record: in the path, or in a value of the query. */
    path: pathTemplate,
    query: query.default({}),
    /** The statuses the documentation gives for a change that was made. */
    success: z.array(z.number().int().min(200).max(299)).min(1),
    /** `anonymize`: the record stays and her data in it are emptied. */
    fate: z.enum(['delete', 'anonymize']).default('delete'),
    /**
     * Whether the documentation says that reading the record afterwards answers "not there". Without
     * it nothing is read back, and the report says "accepted", not "gone".
     */
    readBack: z.boolean(),
    /** What the documentation says really happens, in Polish, for the report. */
    meansPl: textPl,
  })
  .strict()
  .refine((e) => `${e.path} ${Object.values(e.query).join(' ')}`.includes('{id}'), {
    message: 'needs {id}',
    path: ['path'],
  });

const stayingSchema = z
  .object({
    resource: z.string().regex(/^[a-z][a-z0-9_]*$/),
    labelPl: textPl,
    /** Why it stays or cannot be reached, for the report. */
    reasonPl: textPl,
    /** What a person does about it. */
    stepsPl: z.array(textPl).min(1).max(6),
    /** In her copy this is missing. */
    missingPl: textPl.optional(),
  })
  .strict();

/** New lines, control characters and the characters that turn the direction of a text. */
// eslint-disable-next-line no-control-regex -- these are exactly what is looked for
export const NOT_ONE_LINE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;

/** The same characters made visible, for a print that must not depend on any check. */
export function oneLine(text: string): string {
  return text.replace(
    new RegExp(NOT_ONE_LINE.source, 'g'),
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/** Every text of a value, made visible in the same way. */
export function oneLineDeep<T>(value: T): T {
  if (typeof value === 'string') return oneLine(value) as T;
  if (Array.isArray(value)) return value.map((one) => oneLineDeep(one as unknown)) as T;
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value).map(([k, one]) => [oneLine(k), oneLineDeep(one as unknown)]),
    ) as T;
  return value;
}

export const serviceDefinitionSchema = z
  .object({
    version: z.literal(1),
    /** The `type` of the entry in `saas:`. */
    id: z.string().regex(/^[a-z][a-z0-9_-]{1,30}$/),
    labelPl: z.string().min(2).max(60),
    descriptionEn: z.string().min(10).max(200),
    /** The host of every request. Nothing is sent anywhere else. */
    host: hostTemplate,
    /** What the entry has to say besides the key: the part of a host, an id of a list. */
    settings: z
      .record(
        settingName,
        z
          .object({
            form: z.enum(['label', 'host', 'id']),
            labelPl: textPl,
            /** The same for English output. Missing: the form of the setting is named instead. */
            labelEn: z.string().min(3).max(300).optional(),
            /** The only values the setting may take, e.g. the hosts of the regions of a service. */
            oneOf: z.array(z.string().min(1).max(80)).min(1).max(8).optional(),
          })
          .strict()
          .refine((s) => (s.oneOf ?? []).every((v) => SETTING_FORMS[s.form].test(v)), {
            message: 'oneOf holds a value of another form',
            path: ['oneOf'],
          }),
      )
      .default({}),
    auth: authSchema,
    /** Fixed headers the service wants with every call, e.g. a version. Never a secret. */
    headers: z
      .record(
        z
          .string()
          .regex(/^[A-Za-z][A-Za-z0-9-]{1,40}$/)
          .refine((h) => !/^(authorization|cookie|host|content-length)$/i.test(h), 'reserved'),
        z.string().regex(/^[\x20-\x7e]{1,80}$/),
      )
      .default({}),
    /** The `Accept` header, when the service wants another one than `application/json`. */
    accept: z
      .string()
      .regex(/^[\x20-\x7e]{3,80}$/)
      .optional(),
    /** A read that holds nobody's data and proves the key. */
    check: z.object({ path: pathTemplate, query: query.default({}) }).strict(),
    /** Whose account the key opens. Missing: the documentation names no such call. */
    account: z
      .object({
        path: pathTemplate,
        query: query.default({}),
        idAt: fieldPath,
        nameAt: fieldPath.optional(),
      })
      .strict()
      .optional(),
    record: z
      .object({
        resource: z.string().regex(/^[a-z][a-z0-9_]*$/),
        labelPl: textPl,
        /** In the question for a person: "nie wiadomo, czy <recordPl> z adresem ...". */
        recordPl: z.string().min(2).max(40),
        /** Where a person looks it up in the panel of the service. */
        lookPl: z.string().min(2).max(120),
        find: findSchema,
        /** Missing: the documentation shows no read of one record. The copy is then the row of the search. */
        read: readSchema.optional(),
        /** What her copy from this service never holds. */
        missingPl: z.array(textPl).max(6).default([]),
        erase: eraseSchema.optional(),
        /** What a person does when Stonekeep does not erase here. */
        manualPl: z.array(textPl).min(1).max(6),
      })
      .strict(),
    staying: z.array(stayingSchema).max(8).default([]),
    /** Whether the documentation says how letters of an address are compared. */
    lettersDocumented: z.boolean().default(false),
    permissionsPl: z.array(textPl).min(1).max(6),
    limitsPl: z.array(textPl).min(1).max(12),
    docs: z
      .array(
        z
          .object({
            url: z.string().url().startsWith('https://'),
            checkedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          })
          .strict(),
      )
      .min(1)
      .max(12),
  })
  .strict()
  .superRefine((d, ctx) => {
    // Every text may end in a terminal: one line, and nothing that moves the cursor or the direction.
    const walk = (value: unknown, at: (string | number)[]): void => {
      if (typeof value === 'string') {
        if (NOT_ONE_LINE.test(value))
          ctx.addIssue({ code: 'custom', path: at, message: 'one line' });
      } else if (Array.isArray(value)) value.forEach((one, i) => walk(one, [...at, i]));
      else if (typeof value === 'object' && value !== null)
        for (const [k, one] of Object.entries(value)) {
          if (NOT_ONE_LINE.test(k)) ctx.addIssue({ code: 'custom', path: at, message: 'one line' });
          walk(one, [...at, k]);
        }
    };
    walk(d, []);
    const named = [...d.host.matchAll(/\{([A-Za-z0-9]+)\}/g)].map((m) => m[1] ?? '');
    for (const name of named) {
      const setting = d.settings[name];
      if (setting === undefined || setting.form === 'id')
        ctx.addIssue({
          code: 'custom',
          path: ['host'],
          message: `the host uses {${name}}, which has to be a setting of the form label or host`,
        });
      else if ((d.host === `{${name}}`) !== (setting.form === 'host'))
        ctx.addIssue({
          code: 'custom',
          path: ['host'],
          message: 'a whole host needs the form host, a part of one the form label',
        });
    }
    const allowed = new Set(['id', 'value', ...Object.keys(d.settings)]);
    const paths: [string, (string | number)[]][] = [
      [d.check.path, ['check', 'path']],
      [d.account?.path ?? '/', ['account', 'path']],
      [d.record.find.path, ['record', 'find', 'path']],
      [d.record.read?.path ?? '/', ['record', 'read', 'path']],
      [d.record.erase?.path ?? '/', ['record', 'erase', 'path']],
    ];
    for (const [path, at] of paths)
      for (const m of path.matchAll(/\{([^}]*)\}/g))
        if (!allowed.has(m[1] ?? ''))
          ctx.addIssue({ code: 'custom', path: at, message: `unknown {${m[1]}}` });
    for (const [path, at] of paths.slice(0, 2))
      if (/\{(id|value)\}/.test(path))
        ctx.addIssue({ code: 'custom', path: at, message: 'this call must hold no person' });
    const resources = [d.record.resource, `other_${d.record.resource}`];
    for (const [i, s] of d.staying.entries())
      if (
        resources.includes(s.resource) ||
        d.staying.findIndex((o) => o.resource === s.resource) !== i
      )
        ctx.addIssue({ code: 'custom', path: ['staying', i, 'resource'], message: 'used twice' });
    if (d.record.read === undefined && d.record.erase?.readBack === true)
      ctx.addIssue({
        code: 'custom',
        path: ['record', 'erase', 'readBack'],
        message: 'reading back needs record.read',
      });
    if (d.auth.kind === 'token' && /\{(id|value)\}/.test(d.auth.path))
      ctx.addIssue({ code: 'custom', path: ['auth', 'path'], message: 'holds no person' });
    if (d.auth.kind === 'basic' && d.auth.second === (d.auth.password !== undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['auth'],
        message: 'basic needs either a second secret or a fixed password',
      });
  });

export type ServiceDefinition = z.output<typeof serviceDefinitionSchema>;
export type ServiceDefinitionInput = z.input<typeof serviceDefinitionSchema>;

/** The definition, or every reason why it is refused. Nothing of a refused one is used. */
export function parseServiceDefinition(
  input: unknown,
): { ok: true; definition: ServiceDefinition } | { ok: false; problems: string[] } {
  const r = serviceDefinitionSchema.safeParse(input);
  if (r.success) return { ok: true, definition: r.data };
  return {
    ok: false,
    problems: r.error.issues.map((i) => oneLine(`${i.path.join('.') || '(root)'}: ${i.message}`)),
  };
}
