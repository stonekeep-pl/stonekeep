/**
 * The one engine behind every service that is described by data (`schema.ts`).
 *
 * It gives a described service what the hand-written plugins give: an address never decides whose a
 * record is (`whose`), a lost answer of a write is told as lost (`HttpClient`), no redirect is followed and
 * no other host is asked, nothing of a person stands in an error, a log or a report, and "nothing found"
 * is never called "not there".
 *
 * Erasing is refused unless the caller says that this service was checked on a real account. Until then
 * a real run reads, says what it found and gives the manual step; the write path exists and is run only
 * against stand-ins.
 */
import { StonekeepError } from '@stonekeep/core';
import { z } from 'zod';
import type { OperationSupport, PluginCapabilities } from '../capabilities.js';
import { coverageOfFound, type ResourceCoverage } from '../coverage.js';
import { HttpClient, safeCode } from '../http.js';
import { secretRefSchema } from '../secrets.js';
import {
  askWhose,
  basisOf,
  decidedPl,
  emailForms,
  fullName,
  httpOptions,
  idList,
  LETTERS_PL,
  FORMS_PL,
  notConclusive,
  open,
  restOf,
  whose,
  whyPl,
  type Candidate,
  type Whose,
} from '../plugins/shared.js';
import {
  baseEntrySchema,
  columnsOf,
  identityColumnSchema,
  personColumns,
  type PluginContext,
  type ProviderAccount,
  type ProviderBlock,
  type ProviderCopy,
  type RecordHistory,
  type SaasConnector,
  type SaasOutcome,
  type SaasPlugin,
  type SubjectIdentity,
} from '../types.js';
import { settingForm, type ServiceDefinition } from './schema.js';

export interface DefinedOptions {
  /** `user`: a file of the user. Nobody but the user has read it, and every text says so. */
  origin: 'builtin' | 'user';
  /**
   * `refused` until the service was checked on a real account. `stand_in`: for tests that run the
   * write path against a local stand-in. No setting of a project can choose it.
   */
  erase: 'refused' | 'stand_in';
}

const MAX_PAGES = 500;
const MAX_ROWS = 50_000;
/** The field of the question "which record is hers", the same for every described service. */
const HERS = 'recordIds';
const NOT_HERS = 'notRecordIds';

export const OWN_PL =
  'To własna definicja usługi, dopisana przez użytkownika. Nikt poza nim jej nie sprawdził: ani z dokumentacją dostawcy, ani na prawdziwym koncie.';
export const NOT_PROVEN_PL =
  'Stonekeep jeszcze tu nie usuwa: zapisu nie sprawdzono na prawdziwym koncie tej usługi. Znajduje wpis, robi kopię i podaje krok ręczny.';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The field of an answer, or undefined. Only own fields: `constructor` is no field of an answer. */
export function fieldAt(value: unknown, path: string | undefined): unknown {
  let now = value;
  for (const key of path === undefined ? [] : path.split('.')) {
    if (!isObject(now) || !Object.hasOwn(now, key)) return undefined;
    now = now[key];
  }
  return now;
}

const idOf = (v: unknown): string | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v)
    ? String(v)
    : typeof v === 'string' && /^[A-Za-z0-9_.:@-]{1,128}$/.test(v)
      ? v
      : undefined;

/** Loopback and `.test` never lead to a provider (RFC 6761), so a stand-in may live there. */
const isStandInHost = (host: string): boolean =>
  host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host.endsWith('.test');

function entrySchema(d: ServiceDefinition) {
  const settings = Object.fromEntries(
    Object.entries(d.settings).map(([name, s]) => [
      name,
      z
        .string()
        .regex(
          settingForm(s.form),
          `has to be ${s.form === 'id' ? 'an id' : 'a host name in small letters, without https:// and without a path'}`,
        ),
    ]),
  );
  return z
    .object({
      type: z.literal(d.id),
      ...baseEntrySchema,
      apiKey: secretRefSchema,
      ...(d.auth.kind === 'basic' && d.auth.second ? { apiSecret: secretRefSchema } : {}),
      ...settings,
      identity: z.object({ email: identityColumnSchema, ...personColumns }).strict(),
      apiBase: z.string().url().optional(),
    })
    .strict()
    .superRefine((entry, ctx) => {
      const base = (entry as { apiBase?: string }).apiBase;
      if (base === undefined) return;
      const url = new URL(base);
      const named = url.protocol === 'https:' && url.hostname === hostOf(d, entry);
      const plain = url.pathname === '/' && url.search === '' && url.username === '';
      if (!plain || !(named || isStandInHost(url.hostname)))
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['apiBase'],
          message:
            'only the host of this service over https, or a stand-in on this computer or under .test ' +
            '(tylko adres tej usługi przez https albo atrapa na tym komputerze)',
        });
    });
}

const hostOf = (d: ServiceDefinition, entry: Json): string =>
  d.host.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = entry[name];
    return typeof v === 'string' ? v : '';
  });

interface Found extends Whose {
  targets: string[];
}

class DefinedConnector implements SaasConnector {
  readonly type: string;
  readonly name: string;
  readonly identityColumns: Readonly<Record<string, string>>;
  readonly compareColumns: Readonly<Record<string, string>>;
  private readonly http: HttpClient;
  private readonly settings: Record<string, string>;

  constructor(
    private readonly d: ServiceDefinition,
    private readonly options: DefinedOptions,
    entry: Json,
    secrets: { key: string; second?: string },
    ctx: PluginContext,
  ) {
    this.type = d.id;
    this.name = typeof entry['name'] === 'string' ? entry['name'] : d.id;
    ({ identityColumns: this.identityColumns, compareColumns: this.compareColumns } = columnsOf(
      entry['identity'] as Record<string, { column: string }>,
    ));
    this.settings = Object.fromEntries(
      Object.keys(d.settings).map((name) => [name, String(entry[name])]),
    );
    const auth = d.auth;
    const header: Record<string, string> =
      auth.kind === 'header'
        ? { [auth.header.toLowerCase()]: auth.format.replace('{secret}', secrets.key) }
        : {
            authorization: `Basic ${Buffer.from(`${secrets.key}:${secrets.second ?? auth.password ?? ''}`).toString('base64')}`,
          };
    this.http = new HttpClient({
      connector: this.name,
      baseUrl:
        typeof entry['apiBase'] === 'string' ? entry['apiBase'] : `https://${hostOf(d, entry)}`,
      auth: () => Promise.resolve({ ...header, accept: 'application/json' }),
      errorCode: (body) => {
        const code = fieldAt(body, 'code');
        return safeCode(typeof code === 'number' ? String(code) : code);
      },
      ...httpOptions(ctx),
    });
    if (d.account !== undefined) this.account = () => this.askAccount();
  }

  private unexpected(method: string, path: string): StonekeepError {
    return new StonekeepError(
      'IO',
      `${this.name}: ${method} ${path} returned an unexpected response (odpowiedź usługi ma inny kształt niż w dokumentacji: nie wiadomo, sprawdź ręcznie)`,
    );
  }

  /** The settings a path names, and the value or the id when it names them. */
  private params(path: string, more: Record<string, string> = {}): Record<string, string> {
    const all = { ...this.settings, ...more };
    return Object.fromEntries(
      [...path.matchAll(/\{(\w+)\}/g)].map(([, name = '']) => [name, all[name] ?? '']),
    );
  }

  private query(
    query: Readonly<Record<string, string | number>>,
    value?: string,
  ): Record<string, string | number> {
    return Object.fromEntries(
      Object.entries(query).map(([k, v]) => [
        k,
        typeof v === 'string' && value !== undefined ? v.replaceAll('{value}', value) : v,
      ]),
    );
  }

  async verifyCredentials(): Promise<void> {
    const { path, query } = this.d.check;
    const r = await this.http.request({ method: 'GET', path, params: this.params(path), query });
    // A login page answers 200 as well.
    if (!isObject(r.body) && !Array.isArray(r.body)) throw this.unexpected('GET', path);
  }

  private async askAccount(): Promise<ProviderAccount> {
    const a = this.d.account;
    if (a === undefined) throw new StonekeepError('IO', `${this.name}: no account call`);
    const r = await this.http.request({
      method: 'GET',
      path: a.path,
      params: this.params(a.path),
      query: a.query,
    });
    const id = idOf(fieldAt(r.body, a.idAt));
    if (id === undefined) throw this.unexpected('GET', a.path);
    const name = fieldAt(r.body, a.nameAt);
    return {
      id,
      ...(a.nameAt !== undefined && typeof name === 'string' && name !== '' ? { name } : {}),
    };
  }

  /** Present only when the documentation names a call for it. */
  account?: () => Promise<ProviderAccount>;

  private isNotThere(
    expect: { codeAt?: string | undefined; code?: string | number | undefined },
    status: number,
    body: unknown,
  ): boolean {
    if (status !== 404) return false;
    return expect.codeAt === undefined || fieldAt(body, expect.codeAt) === expect.code;
  }

  /** Every record that one spelling of the address brings. */
  private async rowsFor(value: string): Promise<unknown[]> {
    const f = this.d.record.find;
    const params = this.params(f.path, { value });
    if (f.result === 'one') {
      const r = await this.http.request({
        method: 'GET',
        path: f.path,
        params,
        query: this.query(f.query, value),
        allowStatus: [404],
      });
      if (r.status === 404) {
        if (f.notFound && this.isNotThere(f.notFound, 404, r.body)) return [];
        throw this.unexpected('GET', f.path);
      }
      const one = fieldAt(r.body, f.at);
      if (!isObject(one)) throw this.unexpected('GET', f.path);
      return [one];
    }
    const paging = f.paging;
    if (paging === undefined) throw this.unexpected('GET', f.path);
    const rows: unknown[] = [];
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; ; page++) {
      const where =
        paging.kind === 'page'
          ? { [paging.param]: paging.first + page }
          : paging.kind === 'offset'
            ? { [paging.param]: rows.length }
            : cursor === undefined
              ? {}
              : { [paging.param]: cursor };
      const r = await this.http.request({
        method: 'GET',
        path: f.path,
        params,
        query: { ...this.query(f.query, value), [paging.sizeParam]: paging.size, ...where },
      });
      const list = fieldAt(r.body, f.rowsAt);
      if (!Array.isArray(list)) throw this.unexpected('GET', f.path);
      const before = seen.size;
      for (const row of list) {
        const record = fieldAt(row, f.rowAt);
        const id = idOf(fieldAt(record, f.fields.id));
        if (!isObject(record) || id === undefined) throw this.unexpected('GET', f.path);
        if (!seen.has(id)) rows.push(record);
        seen.add(id);
      }
      if (paging.kind === 'cursor') {
        const next = fieldAt(r.body, paging.nextAt);
        if (next === undefined || next === null || next === '') return rows;
        const token =
          idOf(next) ?? (typeof next === 'string' && next.length <= 2000 ? next : undefined);
        // The same cursor again, or a page that brings nothing new: the list is not known to be whole.
        if (token === undefined || token === cursor || seen.size === before)
          throw this.unexpected('GET', f.path);
        cursor = token;
      } else {
        // A service may give fewer rows than asked for, so only an empty page ends the list.
        if (list.length === 0) return rows;
        if (seen.size === before) throw this.unexpected('GET', f.path);
      }
      if (page + 1 >= MAX_PAGES || rows.length >= MAX_ROWS)
        throw new StonekeepError(
          'IO',
          `${this.name}: the list at the provider does not end: stopped after ${page + 1} pages. Nothing was changed there ` +
            '(lista u dostawcy nie ma końca, więc nie wiadomo, czy jest pełna; niczego tam nie zmieniono)',
        );
    }
  }

  private texts(record: unknown, paths: readonly string[]): string[] {
    const inner = this.d.record.find.fields.valueIn;
    return paths.flatMap((path) => {
      const v = fieldAt(record, path);
      return (Array.isArray(v) ? (v as unknown[]) : [v])
        .map((one) => (isObject(one) ? fieldAt(one, inner) : one))
        .filter((one): one is string => typeof one === 'string' && one !== '');
    });
  }

  private async find(identity: SubjectIdentity, known?: RecordHistory): Promise<Found> {
    const f = this.d.record.find;
    const wanted = identity.email?.trim().toLowerCase() ?? '';
    const records = new Map<string, Candidate>();
    for (const form of emailForms(identity.email)) {
      for (const record of await this.rowsFor(form)) {
        const id = idOf(fieldAt(record, f.fields.id));
        if (id === undefined) throw this.unexpected('GET', f.path);
        const has = this.texts(record, f.fields.value).some(
          (v) => v.trim().toLowerCase() === wanted,
        );
        // The answer to "the record with this address" has another address: not what was asked.
        if (!has && f.result === 'one') throw this.unexpected('GET', f.path);
        // A search may bring more than was asked for. Only the rows with her address are candidates.
        if (!has) continue;
        records.set(id, {
          id,
          name: f.fields.name.map((n) =>
            typeof n === 'string'
              ? fieldAt(record, n)
              : fullName(fieldAt(record, n[0]), fieldAt(record, n[1])) || undefined,
          ),
          phones: this.texts(record, f.fields.phones),
        });
      }
    }
    const said = { hers: idList(identity[HERS]), others: idList(identity[NOT_HERS]) };
    const found = whose([...records.values()], identity, said, known);
    const targets = found.hers;
    // `picks` says "this record would be changed". A service that is only read changes none.
    if (this.options.erase === 'stand_in' && this.d.record.erase !== undefined)
      for (const id of targets) known?.picks(id, basisOf(found, id), this.d.record.erase.fate);
    return { ...found, targets };
  }

  async precheck(
    identity: SubjectIdentity,
    known?: RecordHistory,
  ): Promise<readonly ProviderBlock[]> {
    if (!identity.email) return [];
    return askWhose(await this.find(identity, known), {
      service: this.d.labelPl,
      record: this.d.record.recordPl,
      look: this.d.record.lookPl,
      connector: this.name,
      field: HERS,
      not: NOT_HERS,
    });
  }

  /** The record, or undefined when the service gives the documented answer for "not there". */
  private async read(id: string): Promise<Json | undefined> {
    const r = this.d.record.read;
    const answer = await this.http.request({
      method: 'GET',
      path: r.path,
      params: this.params(r.path, { id }),
      query: r.query,
      allowStatus: [404],
    });
    if (this.isNotThere(r.notFound, answer.status, answer.body)) return undefined;
    const record = fieldAt(answer.body, r.at);
    if (answer.status === 200 && isObject(record) && idOf(fieldAt(record, r.idAt)) === id)
      return record;
    throw this.unexpected('GET', r.path);
  }

  async export(identity: SubjectIdentity, known?: RecordHistory): Promise<ProviderCopy> {
    const { resource, missingPl, recordPl } = this.d.record;
    const found: Found = identity.email
      ? await this.find(identity, known)
      : { hers: [], targets: [], others: 0, decided: 0, undecided: 0 };
    const records: ProviderCopy['records'] = [];
    for (const id of found.targets) {
      const data = await this.read(id);
      if (!data) throw this.unexpected('GET', this.d.record.read.path);
      records.push({ resource, data });
    }
    return {
      records,
      undecided: found.undecided,
      missingPl: [
        ...missingPl,
        ...this.d.staying.flatMap((s) => (s.missingPl === undefined ? [] : [s.missingPl])),
        ...(found.others > 0
          ? [`inne wpisy (${recordPl}) z tym adresem, których nie wskazano: ${found.others}`]
          : []),
        ...(this.options.origin === 'user' ? [OWN_PL] : []),
      ],
    };
  }

  private lettersPl(): string {
    return this.d.lettersDocumented ? FORMS_PL : LETTERS_PL;
  }

  async erase(
    identity: SubjectIdentity,
    _mode: string,
    { dryRun, known }: { dryRun: boolean; known?: RecordHistory },
  ): Promise<SaasOutcome> {
    const { resource } = this.d.record;
    const how = this.d.record.erase;
    const own = this.options.origin === 'user' ? `; ${OWN_PL}` : '';
    const staying: ResourceCoverage[] = this.d.staying.map((s) => ({
      resource: s.resource,
      state: 'unknown',
      reason: 'not_covered',
      count: null,
      cause: 'out_of_reach',
    }));
    const retained = this.d.staying.map((s) => ({
      resource: s.resource,
      count: 0,
      countKnown: false,
      reason: s.reasonPl,
    }));
    if (!identity.email)
      return {
        status: 'skipped',
        steps: [],
        retained,
        coverage: [
          {
            resource,
            state: 'missing_identifier',
            reason: 'identifier_not_available',
            count: null,
          },
          ...staying,
        ],
        note: `brak adresu e-mail tej osoby${own}`,
      };
    const found = await this.find(identity, known);
    const { targets, undecided } = found;
    const write = this.options.erase === 'stand_in' ? how : undefined;
    const writes = write !== undefined;
    let confirmed = targets.length;
    let stillThere = 0;
    for (const id of dryRun ? [] : targets) {
      if (write === undefined) break;
      // The read that will say "gone" afterwards has to see the record first. Otherwise its 404 could
      // be the answer of a wrong path and prove nothing.
      if (write.readBack && (await this.read(id)) === undefined)
        throw this.unexpected('GET', this.d.record.read.path);
      const r = await this.http.request({
        method: write.method,
        path: write.path,
        params: this.params(write.path, { id }),
        query: write.query,
        ...(write.readBack ? { allowStatus: [404] } : {}),
        proves: ({ status }) => write.success.includes(status),
      });
      if (!write.readBack) continue;
      // A 404 can be the answer to a repeated call whose first answer was lost. Reading back tells.
      const gone = (await this.read(id)) === undefined;
      if (!gone) stillThere++;
      if (!gone || r.status === 404) confirmed--;
    }
    const coverage: ResourceCoverage[] = [];
    if (undecided > 0)
      coverage.push(
        open(resource, undecided > 1 ? 'several_records' : 'owner_not_confirmed', undecided),
      );
    else {
      if (targets.length === 0) coverage.push(notConclusive(resource));
      else if (!writes)
        coverage.push({
          resource,
          state: 'manual_required',
          reason: how === undefined ? 'no_erase_api' : 'erase_not_proven',
          count: targets.length,
        });
      else if (confirmed > 0 || stillThere === 0)
        coverage.push(coverageOfFound(resource, confirmed, dryRun));
      if (stillThere > 0) coverage.push(open(resource, 'still_there', stillThere));
      if (targets.length > 0 || found.others + found.decided > 0)
        for (const one of restOf(`other_${resource}`, found, dryRun || !writes, false))
          coverage.push(one);
    }
    coverage.push(...staying);
    const note =
      undecided > 0
        ? `nie wiadomo, czy wpis z tym adresem należy do tej osoby${whyPl(found)}; niczego nie zmieniono${decidedPl(found.decided)}`
        : targets.length === 0
          ? `nie znaleziono tej osoby w usłudze ${this.d.labelPl}; ${this.lettersPl()}${decidedPl(found.decided)}`
          : !writes
            ? `znaleziono wpis tej osoby i niczego nie zmieniono. ${how === undefined ? 'Dokumentacja usługi nie opisuje usuwania przez API.' : NOT_PROVEN_PL} Krok ręczny jest w instrukcji${decidedPl(found.decided)}`
            : found.decided > 0
              ? `zmieniono tylko wpis tej osoby${decidedPl(found.decided)}`
              : '';
    return {
      status: 'succeeded',
      steps:
        write !== undefined
          ? [
              { action: write.fate, resource, count: targets.length },
              ...(dryRun || !write.readBack
                ? []
                : [{ action: 'confirm', resource, count: confirmed }]),
            ]
          : [],
      retained,
      coverage,
      ...(note + own === '' ? {} : { note: `${note}${note === '' ? own.slice(2) : own}` }),
    };
  }
}

const support = (
  api: OperationSupport['api'],
  implemented: boolean,
  verified: OperationSupport['verified'],
  notePl?: string,
  stepsPl?: string[],
): OperationSupport => ({
  api,
  implemented,
  verified: implemented ? verified : 'none',
  ...(notePl === undefined ? {} : { notePl }),
  ...(stepsPl === undefined ? {} : { stepsPl }),
});

/** What the table of capabilities says about a described service. Made from the description alone. */
export function capabilitiesOf(d: ServiceDefinition, options: DefinedOptions): PluginCapabilities {
  // A stand-in of our own for a built-in service. A file of the user: nothing that we know of.
  const checked = options.origin === 'builtin' ? 'mock' : 'none';
  const { record } = d;
  const writes = options.erase === 'stand_in' && record.erase !== undefined;
  return {
    version: 1,
    labelPl: options.origin === 'user' ? `${d.labelPl} (definicja własna)` : d.labelPl,
    resources: [
      {
        resource: record.resource,
        labelPl: record.labelPl,
        operations: {
          search: support(
            'documented',
            true,
            checked,
            'Po adresie e-mail. Adresy porównuje Stonekeep. Gdy nie wiadomo, czyj jest wpis, Stonekeep się zatrzymuje i pyta.',
          ),
          export: support('documented', true, checked),
          erase: support(
            record.erase === undefined ? 'not_documented' : 'documented',
            writes,
            checked,
            record.erase === undefined
              ? 'Dokumentacja nie opisuje usuwania przez API.'
              : `${writes ? '' : `${NOT_PROVEN_PL} `}Według dokumentacji: ${record.erase.meansPl}`,
          ),
          ...(writes && record.erase?.readBack === true
            ? {
                confirm: support(
                  'documented',
                  true,
                  checked,
                  'Po zmianie wpis jest czytany jeszcze raz i musi go już nie być.',
                ),
              }
            : {}),
          ...(writes
            ? {}
            : {
                manual: support(
                  record.erase === undefined ? 'not_documented' : 'documented',
                  true,
                  checked,
                  'Stonekeep podaje, ile wpisów znalazł, i zostawia sprawę otwartą do potwierdzenia przez człowieka.',
                  record.manualPl,
                ),
              }),
        },
      },
      {
        resource: `other_${record.resource}`,
        labelPl: `Inne wpisy z tym samym adresem (${record.recordPl})`,
        operations: {
          search: support(
            'documented',
            true,
            checked,
            'Stonekeep podaje, ile ich jest, i nie zmienia ich bez decyzji człowieka.',
          ),
        },
      },
      ...d.staying.map((s) => ({
        resource: s.resource,
        labelPl: s.labelPl,
        operations: {
          manual: support('not_documented', true, checked, s.reasonPl, s.stepsPl),
        },
      })),
    ],
    matching: [
      {
        field: 'email',
        trust: 'probable',
        notePl:
          'Sam adres nie dowodzi, czyj to wpis: musi się zgadzać też pełne imię z nazwiskiem, nic nie może przeczyć, a innego wpisu z tym adresem nigdy nie było. Inaczej rozstrzyga człowiek.',
      },
    ],
    permissions: d.permissionsPl,
    dryRun: 'reads_only',
    docs: d.docs,
    limitsPl: [
      ...(options.origin === 'user' ? [OWN_PL] : []),
      options.origin === 'user'
        ? 'Nie sprawdzono na żadnym koncie.'
        : 'Sprawdzone tylko na lokalnej atrapie zrobionej według dokumentacji, nie na prawdziwym koncie.',
      ...(writes ? [] : [NOT_PROVEN_PL]),
      ...(d.lettersDocumented
        ? []
        : [
            'Dokumentacja nie mówi, jak usługa porównuje adres przy wyszukiwaniu, więc „nie znaleziono” nie znaczy „nie ma”.',
          ]),
      ...(d.account === undefined
        ? [
            'Dokumentacja nie podaje wywołania, które mówi, czyje to konto. Stonekeep nie potwierdzi więc sam, że klucz otwiera właściwe konto.',
          ]
        : []),
      ...d.limitsPl,
    ],
    gdprRole: 'to_be_assessed',
  };
}

/** A plugin made from a description. The description has passed `parseServiceDefinition`. */
export function definedPlugin(
  definition: ServiceDefinition,
  options: DefinedOptions = { origin: 'builtin', erase: 'refused' },
): SaasPlugin<Json> {
  return {
    type: definition.id,
    description:
      options.origin === 'user'
        ? `${definition.descriptionEn} (the user's own definition, unproven)`
        : `${definition.descriptionEn} (finds and copies; erasing is refused until checked on a real account)`,
    configSchema: entrySchema(definition),
    capabilities: capabilitiesOf(definition, options),
    async create(config, ctx) {
      const key = await ctx.secrets.resolve(String(config['apiKey']));
      const second =
        typeof config['apiSecret'] === 'string'
          ? (await ctx.secrets.resolve(config['apiSecret'])).reveal()
          : undefined;
      return new DefinedConnector(
        definition,
        options,
        config,
        { key: key.reveal(), ...(second === undefined ? {} : { second }) },
        ctx,
      );
    },
  };
}
