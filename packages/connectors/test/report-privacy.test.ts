/* eslint-disable @typescript-eslint/no-non-null-assertion, no-control-regex -- indexing fixed test fixtures; control characters are what is looked for */
/**
 * Privacy tests of the report "Raport zmian i realizacji wniosku", written against the contract
 * (`report/types.ts`) and not against the code of the modules. Two invented projects carry canaries
 * in every free-text and identifier position; whatever of one project shows up in the output of the
 * other, or whatever of a value shows up in the client page, is a defect.
 *
 * A mock proves nothing about a real provider. These tests prove what the report prints, not what a
 * provider did.
 */
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { StonekeepError, addCaseEvent } from '@stonekeep/core';
import { buildReports, type ReportInput } from '../src/report/build.js';
import { renderClientReportHtml } from '../src/report/client-html.js';
import { verifyReportFolder, writeReportFolder } from '../src/report/manifest.js';
import { renderTechnicalAppendixHtml } from '../src/report/technical-html.js';
import {
  REPORT_VERSION,
  type ClientReport,
  type ReportManifest,
  type TechnicalAppendix,
} from '../src/report/types.js';
import {
  LONG,
  ODRA as ODRA_BEFORE,
  PAYLOADS,
  WISLA as WISLA_BEFORE,
  allOf,
  filesOf,
  type ProjectFixture,
} from './report-fixtures.js';

// ---------------------------------------------------------------------------
// Helpers

/**
 * The fixture runs Przelewy24 with one of its two manual steps, and its open case does not name the
 * run. A run that leaves out a declared step, a change nobody decided on and a run the case does not
 * name keep a report open, so all three are completed here.
 */
function complete(p: ProjectFixture): ProjectFixture {
  const report: ProjectFixture['report'] = (tweak) =>
    p.report((r) => {
      for (const c of r['connectors'] as { connector: string; coverage?: unknown[] }[])
        if (c.connector === 'przelewy24')
          c.coverage?.push({
            resource: 'blik_alias',
            state: 'manual_required',
            reason: 'no_erase_api',
            count: null,
          });
      tweak?.(r);
    });
  const open = () => ({
    project: p.project,
    case: addCaseEvent(p.dsar('open'), {
      type: 'step_attempted',
      at: '2026-12-02T12:00:00+01:00',
      by: 'osoba upoważniona',
      reason: 'wykonanie według planu',
      step: 'erase',
      closure: { reportId: p.runId, decision: 'open', canConfirm: false },
    }),
  });
  const deletion = () => ({ project: p.project, caseNumber: p.caseNumber, report: report() });
  return {
    ...p,
    report,
    input: (over = {}) => p.input({ deletion: deletion(), dsar: open(), ...over }),
    closedInput: (over = {}) =>
      p.closedInput({
        deletion: deletion(),
        confirmations: [p.confirmation, { ...p.confirmation, resource: 'blik_alias' }],
        review: { project: p.project, result: { version: 1, ok: true, findings: [] } },
        ...over,
      }),
  };
}
const WISLA = complete(WISLA_BEFORE);
const ODRA = complete(ODRA_BEFORE);

interface Rendered {
  client: ClientReport;
  technical: TechnicalAppendix;
  clientHtml: string;
  technicalHtml: string;
  clientJson: string;
  technicalJson: string;
}

function render(input: ReportInput): Rendered {
  const { client, technical } = buildReports(input);
  return {
    client,
    technical,
    clientHtml: renderClientReportHtml(client),
    technicalHtml: renderTechnicalAppendixHtml(technical),
    clientJson: `${JSON.stringify(client, null, 2)}\n`,
    technicalJson: `${JSON.stringify(technical, null, 2)}\n`,
  };
}

const everything = (r: Rendered): Record<string, string> => ({
  'client html': r.clientHtml,
  'client json': r.clientJson,
  'technical html': r.technicalHtml,
  'technical json': r.technicalJson,
});

function found(needles: readonly string[], haystacks: Record<string, string>): string[] {
  return Object.entries(haystacks).flatMap(([where, text]) =>
    needles.filter((n) => n !== '' && text.includes(n)).map((n) => `${where}: ${n}`),
  );
}

// jsdom ships no types and the base config has no DOM library: only what the tests use is declared.
interface El {
  tagName: string;
  attributes: ArrayLike<{ name: string; value: string }>;
  textContent: string | null;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  remove(): void;
  querySelector(selector: string): El | null;
  querySelectorAll(selector: string): ArrayLike<El>;
}
interface Document extends El {
  title: string;
  body: El;
}
const jsdom = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (
    html: string,
    options: { virtualConsole: unknown },
  ) => { window: { document: Document } };
  VirtualConsole: new () => unknown;
};
// jsdom cannot read `@page` margin boxes and says so on the console; that is not a finding.
const dom = (html: string): Document =>
  new jsdom.JSDOM(html, { virtualConsole: new jsdom.VirtualConsole() }).window.document;
const each = (list: ArrayLike<El>, fn: (e: El) => void): void => Array.from(list).forEach(fn);

/** Text a reader sees: no style, no markup. */
function visibleText(html: string): string {
  const d = dom(html);
  each(d.querySelectorAll('style, script'), (e) => e.remove());
  return `${d.title}\n${d.body.textContent ?? ''}`;
}

const ABSOLUTE_PATH = [
  /\b[A-Za-z]:[\\/]/,
  /(?:^|[\s"'(=])\/(?:home|Users|tmp|var|etc|usr|root|mnt)\//,
  /\\\\[\w.-]+\\/,
];
const EMAIL = /\w[\w.+-]*@[\w-]+\.[a-z]{2,}/i;
const SECRET_SHAPES = [/sk_(?:live|test)_/, /whsec_/, /\bcus_[a-z0-9]/i, /\bpi_[a-z0-9]{6,}/i];

const tmpRoots: string[] = [];
const scratch = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'stonekeep-privacy-'));
  tmpRoots.push(dir);
  return dir;
};
afterAll(() => tmpRoots.forEach((d) => rmSync(d, { recursive: true, force: true })));

function writeFolder(
  dir: string,
  r: Rendered,
): { manifest: ReportManifest; manifestSha256: string } {
  return writeReportFolder(
    dir,
    filesOf(
      { client: r.clientHtml, technical: r.technicalHtml },
      { client: r.client, technical: r.technical },
    ),
    {
      project: r.client.project,
      caseNumber: r.client.caseNumber,
      runId: r.technical.runId,
      simulation: r.client.simulation,
    },
  );
}

const conn = (r: Record<string, unknown>, i: number): Record<string, unknown> =>
  (r['connectors'] as Record<string, unknown>[])[i] as Record<string, unknown>;
const cvg = (r: Record<string, unknown>, i: number, j: number): Record<string, unknown> =>
  (conn(r, i)['coverage'] as Record<string, unknown>[])[j] as Record<string, unknown>;

const refused = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
};

/** Every variant of one project that exercises another code path. */
function variants(p: ProjectFixture): Record<string, ReportInput> {
  return {
    open: p.input(),
    closed: p.closedInput(),
    // The closed case again, with the canaries of the map review.
    questions: p.closedInput({ review: p.input().review }),
    old: p.oldInput(),
    dryRun: p.input({
      deletion: {
        project: p.project,
        caseNumber: p.caseNumber,
        report: p.report((r) => (r['dryRun'] = true)),
      },
    }),
    hostile: hostileInput(p),
  };
}

/** The same closed request with a payload in every position that is printed. */
function hostileInput(p: ProjectFixture): ReportInput {
  const t = p.key;
  const closed = p.closedInput();
  const project = `sklep"><img src=x onerror=alert('${t}')>`;
  const caseNumber = `"} body{background:url(https://evil.example/${t}.css)} /*${t}`;
  const [t0, t1, t2, t3] = p.tables as [string, string, string, string];
  return {
    ...closed,
    client: `${PAYLOADS.script(t)} ${PAYLOADS.formula(t)}`,
    project,
    caseNumber,
    labels: {
      project,
      tables: {
        [t0]: PAYLOADS.formula(t),
        [t1]: PAYLOADS.img(t),
        [t2]: PAYLOADS.svg(t),
        [t3]: PAYLOADS.attr(t),
      },
      systems: { postgres: PAYLOADS.link(t), stripe: PAYLOADS.js() },
      resources: { przelewy24: { transaction: PAYLOADS.style() } },
    },
    confirmations: [
      {
        ...p.confirmation,
        confirmedBy: PAYLOADS.script(t),
        evidence: PAYLOADS.attr(t),
      },
    ],
    approvals: p.approvals.map((a) => ({
      ...a,
      reference: PAYLOADS.formula2(),
      approvedBy: PAYLOADS.img(t),
    })),
    deletion: {
      project,
      caseNumber,
      report: p.report(),
    },
    dsar: closed.dsar ? { project, case: { ...closed.dsar.case, id: caseNumber } } : undefined,
    review: closed.review
      ? {
          project,
          result: {
            ...closed.review.result,
            findings: closed.review.result.findings.map((f) => ({
              ...f,
              fieldId: `${f.fieldId}.${PAYLOADS.img(t)}`,
            })),
          },
        }
      : undefined,
  };
}

// ---------------------------------------------------------------------------
// Structure of the page

const ALLOWED_TAGS = new Set(
  'html head meta title style body main header h1 h2 h3 p span b small div section table caption colgroup col thead tbody tr th td ul ol li dl dt dd code strong br footer'.split(
    ' ',
  ),
);

/** No script, no event attribute, no link, no external address, no tag outside the list. */
function structureProblems(html: string): string[] {
  const d = dom(html);
  const problems: string[] = [];
  for (const el of Array.from(d.querySelectorAll('*'))) {
    const tag = el.tagName.toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) problems.push(`tag <${tag}>`);
    const csp =
      tag === 'meta' && el.getAttribute('http-equiv')?.toLowerCase() === 'content-security-policy';
    if (tag === 'meta' && /refresh/i.test(el.getAttribute('http-equiv') ?? ''))
      problems.push('meta refresh');
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith('on')) problems.push(`event attribute ${name} on <${tag}>`);
      if (
        [
          'href',
          'src',
          'srcset',
          'action',
          'formaction',
          'poster',
          'background',
          'xlink:href',
        ].includes(name)
      )
        problems.push(`${name} on <${tag}>`);
      if (csp && name === 'content') continue;
      if (
        /javascript:|https?:\/\/|\/\/[\w-]+\.|data:text|expression\(|url\(|@import/i.test(
          attr.value,
        )
      )
        problems.push(`address or script in ${name} on <${tag}>`);
    }
  }
  if (d.querySelectorAll('style').length !== 1) problems.push('not exactly one <style>');
  // Text inside a CSS string literal is inert; only what stands outside of one can act.
  const css = (d.querySelector('style')?.textContent ?? '').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  if (/@import|url\(|expression\(|evil\.example|<\/?style/i.test(css))
    problems.push('css holds a reference');
  if (d.querySelectorAll('main').length > 1) problems.push('more than one <main>');
  return problems;
}

// ---------------------------------------------------------------------------

describe('projects never mix', () => {
  for (const [a, b] of [
    [WISLA, ODRA],
    [ODRA, WISLA],
  ] as const) {
    it(`no canary, name, id or hash of ${b.key} in any output for ${a.key}`, () => {
      for (const [name, input] of Object.entries(variants(a))) {
        // Build the other project in between: nothing may stay behind in a module.
        render(variants(b)[name] as ReportInput);
        const out = render(input);
        expect(found(allOf(b), everything(out)), `${a.key}/${name}`).toEqual([]);
      }
    });
  }

  it('the output does not depend on what was built before', () => {
    const first = render(WISLA.closedInput());
    render(ODRA.closedInput());
    render(ODRA.input());
    expect(render(WISLA.closedInput())).toEqual(first);
  });

  const cases: [string, (a: ProjectFixture, b: ProjectFixture) => Partial<ReportInput>, RegExp][] =
    [
      [
        'deletion report of another project',
        (a, b) => ({
          deletion: { project: b.project, caseNumber: a.caseNumber, report: a.report() },
        }),
        /another project/,
      ],
      [
        'deletion report of another case',
        (a, b) => ({
          deletion: { project: a.project, caseNumber: b.caseNumber, report: a.report() },
        }),
        /another project/,
      ],
      [
        'whole deletion report of the other project',
        (a, b) => ({
          deletion: { project: b.project, caseNumber: b.caseNumber, report: b.report() },
        }),
        /another project/,
      ],
      [
        'case of another project',
        (a, b) => ({ dsar: { project: b.project, case: b.dsar('open') } }),
        /another project/,
      ],
      [
        'case of another project without a project name',
        (_a, b) => ({ dsar: { case: b.dsar('open') } }),
        /another project/,
      ],
      [
        'map review of another project',
        (a, b) => ({ review: { project: b.project, result: b.input().review!.result } }),
        /another project/,
      ],
      [
        'names of another project',
        (a, b) => ({ labels: { ...b.input().labels, project: b.project } }),
        /another project/,
      ],
      [
        'confirmation of another run',
        (a, b) => ({ confirmations: [{ ...a.confirmation, report: b.runId }] }),
        /another project/,
      ],
      ['run id of another run', (a, b) => ({ runId: b.runId }), /another project/],
    ];
  it.each(cases)('is refused: %s', (_name, mix, message) => {
    const e = refused(() => buildReports({ ...WISLA.input(), ...mix(WISLA, ODRA) }));
    expect(e).toBeInstanceOf(StonekeepError);
    expect((e as Error).message).toMatch(message);
  });

  it('says in the appendix when it could not tell where a file came from', () => {
    // The formats do not name their project. Mixed in silently, they would look right.
    const input = WISLA.input({
      deletion: { report: ODRA.report() },
      dsar: undefined,
      review: undefined,
    });
    const out = render(input);
    expect(out.technical.howToVerify.join('\n')).toMatch(/zgodności nie sprawdzono/);
    expect(out.client.state).not.toBe('closed');
  });

  it('does not write files of another project into one folder', () => {
    const a = render(WISLA.closedInput());
    const b = render(ODRA.closedInput());
    const meta = {
      project: a.client.project,
      caseNumber: a.client.caseNumber,
      runId: a.technical.runId,
      simulation: false,
    };
    const files = filesOf(
      { client: a.clientHtml, technical: a.technicalHtml },
      { client: a.client, technical: b.technical },
    );
    const dir = join(scratch(), 'mixed');
    expect(refused(() => writeReportFolder(dir, files, meta))).toBeInstanceOf(StonekeepError);
    expect(existsSync(dir)).toBe(false);
    // The same with the client model of the other project.
    const files2 = filesOf(
      { client: a.clientHtml, technical: a.technicalHtml },
      { client: b.client, technical: a.technical },
    );
    expect(
      refused(() => writeReportFolder(join(scratch(), 'mixed2'), files2, meta)),
    ).toBeInstanceOf(StonekeepError);
  });

  it('finds a file of another project even when the manifest was made to fit it', () => {
    const a = render(WISLA.closedInput());
    const b = render(ODRA.closedInput());
    const dir = join(scratch(), 'swapped');
    const written = writeFolder(dir, a);
    const other = `${JSON.stringify(b.technical, null, 2)}\n`;
    writeFileSync(join(dir, 'zalacznik-techniczny.json'), other);
    const manifest = {
      ...written.manifest,
      files: written.manifest.files.map((f) =>
        f.path === 'zalacznik-techniczny.json'
          ? {
              ...f,
              size: Buffer.byteLength(other),
              sha256: createHash('sha256').update(other).digest('hex'),
            }
          : f,
      ),
    };
    writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const result = verifyReportFolder(dir);
    expect(result.ok).toBe(false);
    expect(result.problems.map((p) => p.code)).toContain('mixed_projects');
  });
});

describe('the client report holds no value, key, source, identifier or table name', () => {
  const clientNeedles = (p: ProjectFixture) => [
    ...p.secrets,
    ...p.tables,
    ...p.hashes,
    p.runId,
    'przelewy24',
    'postgres',
    'consent_',
    'stripe_',
  ];

  for (const p of [WISLA, ODRA]) {
    for (const name of ['open', 'closed', 'questions', 'old', 'dryRun'] as const) {
      it(`${p.key}/${name}: page and JSON`, () => {
        const out = render(variants(p)[name] as ReportInput);
        const hay = { 'client html': out.clientHtml, 'client json': out.clientJson };
        expect(found(clientNeedles(p), hay)).toEqual([]);
        const text = visibleText(out.clientHtml);
        for (const re of [
          ...ABSOLUTE_PATH,
          EMAIL,
          ...SECRET_SHAPES,
          /[a-z0-9]_[a-z0-9]/i,
          /\b[0-9a-f]{12,}\b/i,
          /https?:\/\//,
        ])
          expect(text, String(re)).not.toMatch(re);
        const json = out.clientJson;
        for (const re of [
          ...ABSOLUTE_PATH,
          EMAIL,
          ...SECRET_SHAPES,
          /\b[0-9a-f]{12,}\b/i,
          /https?:\/\//,
        ])
          expect(json, String(re)).not.toMatch(re);
        expect(out.clientJson).not.toContain(homedir().replaceAll('\\', '\\\\'));
      });
    }
  }

  it('the client model has only the fields of the contract', () => {
    const allowed: Record<string, readonly string[]> = {
      '': [
        'version',
        'kind',
        'simulation',
        'title',
        'client',
        'issuer',
        'project',
        'caseNumber',
        'createdOn',
        'state',
        'results',
        'interim',
        'erasureRequested',
        'openCount',
        'changesCompared',
        'changes',
        'items',
        'decisions',
        'scope',
        'openTasks',
        'roles',
        'nextDate',
      ],
      changes: ['text', 'question'],
      items: ['label', 'system', 'status', 'unknown', 'text', 'confirmation', 'nothing'],
      interim: ['text', 'promised', 'promisePassed'],
      results: ['right', 'result', 'fulfilled', 'reason'],
      confirmation: ['by', 'on', 'evidence'],
      decisions: ['what', 'by', 'on'],
      scope: ['checked', 'notChecked'],
      openTasks: ['text', 'owner', 'due'],
      roles: ['role', 'task'],
      nextDate: ['on', 'meaning'],
    };
    const walk = (value: unknown, where: string, problems: string[]): void => {
      if (Array.isArray(value)) {
        value.forEach((v) => walk(v, where, problems));
        return;
      }
      if (value === null || typeof value !== 'object') return;
      for (const [k, v] of Object.entries(value)) {
        if (!(allowed[where] ?? []).includes(k)) problems.push(`${where || 'root'}.${k}`);
        walk(v, k, problems);
      }
    };
    for (const input of Object.values(variants(WISLA))) {
      const problems: string[] = [];
      walk(JSON.parse(render(input).clientJson), '', problems);
      expect(problems).toEqual([]);
    }
    const c = JSON.parse(render(WISLA.closedInput()).clientJson) as ClientReport;
    expect(c.version).toBe(REPORT_VERSION);
    expect(c.kind).toBe('client');
  });

  it('a name that repeats a table, holds an e-mail, a key or a path is not shown as a name', () => {
    const bad = [
      WISLA.tables[0] as string,
      `Faktury ${WISLA.secrets[0]}`,
      `Faktury ${WISLA.secrets[3]}`,
      `Faktury ${WISLA.secrets[2]}`,
      'C:\\Users\\wisla\\faktury',
      '/home/wisla/faktury',
      'Zamówienia 90010112345',
    ];
    for (const value of bad) {
      const labels = {
        ...WISLA.input().labels,
        tables: { ...WISLA.input().labels!.tables, [WISLA.tables[0] as string]: value },
      };
      if (value !== WISLA.tables[0]) {
        const e = refused(() => render(WISLA.input({ labels })));
        expect(e, value).toBeInstanceOf(StonekeepError);
        expect((e as Error).message).not.toContain(value);
        continue;
      }
      const out = render(WISLA.input({ labels }));
      expect(
        found([value], { 'client html': out.clientHtml, 'client json': out.clientJson }),
        value,
      ).toEqual([]);
      expect(out.client.state).toBe('to_complete');
      expect(out.client.openTasks.map((t) => t.text).join('\n')).toMatch(/Nadaj nazwę/);
      expect(out.client.items.some((i) => /brak nazwy dla klienta|pozycja \d/.test(i.label))).toBe(
        true,
      );
    }
  });

  it('evidence with an e-mail or a path is refused without repeating it', () => {
    const evidence = [
      WISLA.secrets[10] as string,
      `skan ${WISLA.secrets[6]}`,
      `zgłoszenie ${WISLA.secrets[2]}`,
    ];
    for (const e of evidence) {
      const error = refused(() =>
        render(WISLA.closedInput({ confirmations: [{ ...WISLA.confirmation, evidence: e }] })),
      );
      expect(error).toBeInstanceOf(StonekeepError);
      for (const secret of [e, ...WISLA.secrets])
        expect((error as Error).message).not.toContain(secret);
    }
  });

  it('shows a plain case reference as the proof, with a role and a date', () => {
    const out = render(WISLA.closedInput());
    const row = out.client.items.find((i) => i.system === 'Przelewy24');
    expect(row?.confirmation).toEqual({
      by: 'osoba prowadząca sprawę',
      on: '2026-12-04',
      evidence: 'zgłoszenie 2026/14 do Przelewy24',
    });
  });
});

describe('the technical appendix holds identifiers and counts, never values, secrets or paths', () => {
  for (const p of [WISLA, ODRA]) {
    for (const name of ['open', 'closed', 'questions', 'old', 'dryRun'] as const) {
      it(`${p.key}/${name}`, () => {
        const out = render(variants(p)[name] as ReportInput);
        const hay = { 'technical html': out.technicalHtml, 'technical json': out.technicalJson };
        expect(found(p.secrets, hay)).toEqual([]);
        const text = visibleText(out.technicalHtml);
        for (const re of [...ABSOLUTE_PATH, EMAIL, ...SECRET_SHAPES, /https?:\/\//])
          expect(text, String(re)).not.toMatch(re);
        for (const re of [...ABSOLUTE_PATH, EMAIL, ...SECRET_SHAPES, /https?:\/\//])
          expect(out.technicalJson, String(re)).not.toMatch(re);
        for (const where of [process.cwd(), homedir(), tmpdir()])
          expect(out.technicalHtml + out.technicalJson).not.toContain(where);
        // Identifiers belong here.
        expect(out.technicalJson).toContain(p.tables[0]);
      });
    }
  }

  it('does not copy an unknown member of the context, the report or a connector', () => {
    const out = render(WISLA.closedInput());
    expect(Object.keys(out.technical).sort()).toEqual([
      'caseNumber',
      'changesCompared',
      'commit',
      'connectors',
      'dataMap',
      'howToVerify',
      'interim',
      'kind',
      'policy',
      'project',
      'resources',
      'reviewFindings',
      'runId',
      'simulation',
      'tool',
      'version',
    ]);
    for (const c of out.technical.connectors)
      expect(Object.keys(c).sort()).toEqual(['checkedAgainst', 'name', 'type']);
    for (const r of out.technical.resources)
      expect(Object.keys(r).sort()).toEqual(['connector', 'count', 'reason', 'resource', 'state']);
  });

  it('says that a check against a mock proves nothing about the provider', () => {
    const out = render(WISLA.closedInput());
    expect(out.technicalHtml).toMatch(/atrap/i);
    expect(out.technical.connectors.find((c) => c.name === 'przelewy24')?.checkedAgainst).toMatch(
      /atrap|mock/i,
    );
  });
});

/**
 * Positions that could carry a value into the output. Each position is tried with an e-mail, an
 * external id, an API-key-like string and two absolute paths. A refusal (StonekeepError) is fine.
 */
describe('probes: a value in an identifier position does not reach any page', () => {
  const p = WISLA;
  const values = {
    email: p.secrets[0] as string,
    externalId: p.secrets[2] as string,
    apiKey: p.secrets[3] as string,
    winPath: p.secrets[5] as string,
    posixPath: p.secrets[6] as string,
  };
  type Put = (v: string) => ReportInput;
  const withReport =
    (tweak: (r: Record<string, unknown>, v: string) => void): Put =>
    (v) =>
      p.input({
        deletion: {
          project: p.project,
          caseNumber: p.caseNumber,
          report: p.report((r) => tweak(r, v)),
        },
      });
  const connector = (r: Record<string, unknown>, name: string): Record<string, unknown> =>
    (r['connectors'] as Record<string, unknown>[]).find((c) => c['connector'] === name) as Record<
      string,
      unknown
    >;

  const positions: Record<string, Put> = {
    'coverage resource of a plugin': withReport((r, v) => {
      (connector(r, 'stripe')['coverage'] as { resource: string }[])[0]!.resource = v;
    }),
    'table in a step of the database': withReport((r, v) => {
      (
        (connector(r, 'postgres')['database'] as { steps: { table: string }[] }).steps[0] as {
          table: string;
        }
      ).table = v;
    }),
    'table not covered': withReport((r, v) => {
      (
        (connector(r, 'postgres')['database'] as { uncovered: { table: string }[] })
          .uncovered[0] as { table: string }
      ).table = v;
    }),
    'connector name': withReport((r, v) => {
      connector(r, 'stripe')['connector'] = v;
    }),
    'connector type': withReport((r, v) => {
      connector(r, 'stripe')['type'] = v;
    }),
    'run id': withReport((r, v) => {
      r['id'] = v;
    }),
    'field of the map review': (v) => ({
      ...p.input(),
      review: {
        project: p.project,
        result: {
          version: 1,
          ok: true,
          findings: [{ rule: 'field-added', fieldId: `${p.tables[0]}.${v}`, blocking: false }],
        },
      },
    }),
    'whole id of a finding': (v) => ({
      ...p.input(),
      review: {
        project: p.project,
        result: {
          version: 1,
          ok: true,
          findings: [{ rule: 'policy-changed', fieldId: `unreadable:${v}`, blocking: false }],
        },
      },
    }),
    'recipient of a finding': (v) => ({
      ...p.input(),
      review: {
        project: p.project,
        result: {
          version: 1,
          ok: true,
          findings: [
            { rule: 'recipient-added', fieldId: `${p.tables[0]}.x`, blocking: false, after: v },
          ],
        },
      },
    }),
    'name of a table': (v) => ({
      ...p.input(),
      labels: {
        ...p.input().labels,
        tables: { ...p.input().labels!.tables, [p.tables[0] as string]: v },
      },
    }),
    'name of a system': (v) => ({
      ...p.input(),
      labels: { ...p.input().labels, systems: { stripe: v } },
    }),
    'name of a record': (v) => ({
      ...p.input(),
      labels: { ...p.input().labels, resources: { przelewy24: { transaction: v } } },
    }),
    'evidence of a confirmation': (v) =>
      p.closedInput({ confirmations: [{ ...p.confirmation, evidence: v }] }),
    'role of a confirmation': (v) =>
      p.closedInput({ confirmations: [{ ...p.confirmation, confirmedBy: v }] }),
    'reference of an approval': (v) =>
      p.closedInput({ approvals: p.approvals.map((a) => ({ ...a, reference: v })) }),
    'role of an approval': (v) =>
      p.closedInput({ approvals: p.approvals.map((a) => ({ ...a, approvedBy: v })) }),
    'commit author in the context': (v) => ({
      ...p.input(),
      context: { ...p.input().context, author: v } as ReportInput['context'],
    }),
  };

  // Text written by people. Must never reach a page, whatever the value looks like.
  const IDENTIFIER_POSITIONS = [
    'coverage resource of a plugin',
    'table in a step of the database',
    'table not covered',
    'connector name',
    'connector type',
    'run id',
    'field of the map review',
    'whole id of a finding',
  ];
  const probe = (position: string): string[] => {
    const leaks: string[] = [];
    for (const [kind, value] of Object.entries(values)) {
      try {
        const out = render((positions[position] as Put)(value));
        // The page of the client must stay clean in every position, the appendix is checked below.
        leaks.push(...found([value], everything(out)).map((l) => `${kind} -> ${l}`));
      } catch (e) {
        expect(e).toBeInstanceOf(StonekeepError);
      }
    }
    return leaks;
  };
  const free = Object.keys(positions).filter((x) => !IDENTIFIER_POSITIONS.includes(x));
  it.each(free)('free text: %s', (position) => expect(probe(position)).toEqual([]));
  // DEFECT while red: identifiers go to the appendix as they are, unless they look like an e-mail or a
  // long number. An external id, a key or a path in such a position is printed.
  it.each(IDENTIFIER_POSITIONS)('identifier: %s', (position) =>
    expect(probe(position)).toEqual([]),
  );

  it('a path or a key in an identifier position never reaches the CLIENT page', () => {
    for (const position of IDENTIFIER_POSITIONS)
      for (const value of Object.values(values)) {
        try {
          const out = render((positions[position] as Put)(value));
          expect(
            found([value], { 'client html': out.clientHtml, 'client json': out.clientJson }),
            `${position}: ${value}`,
          ).toEqual([]);
        } catch (e) {
          expect(e).toBeInstanceOf(StonekeepError);
        }
      }
  });
});

describe('a manual step is never done without a confirmation', () => {
  const p = WISLA;
  const manual = (r: Rendered) => r.client.items.find((i) => i.system === 'Przelewy24')!;

  it('no confirmation: the step is open, the page says so, the case is not closed', () => {
    const out = render(p.input());
    expect(manual(out).status).toBe('to_complete');
    expect(manual(out).confirmation).toBeUndefined();
    expect(out.client.state).toBe('to_complete');
    expect(out.client.openTasks.some((t) => /ręcznie/.test(t.text))).toBe(true);
    expect(visibleText(out.clientHtml)).toContain('Do uzupełnienia');
    expect(visibleText(out.clientHtml)).not.toContain('Zamknięte');
  });

  const c = p.confirmation;
  const near: [string, unknown][] = [
    ['another connector', { ...c, connector: 'stripe' }],
    ['another record', { ...c, resource: 'blik_alias' }],
    ['dated before the run', { ...c, confirmedOn: '2026-12-01' }],
    ['dated in the future', { ...c, confirmedOn: '2026-12-11' }],
    ['not a date', { ...c, confirmedOn: 'wczoraj' }],
    ['no evidence', { ...c, evidence: '' }],
    ['blank evidence', { ...c, evidence: '   ' }],
    ['no role', { ...c, confirmedBy: '' }],
    ['not an object', 'potwierdzam'],
    ['null', null],
    ['an array', [c]],
  ];
  it.each(near)('a confirmation that does not fit (%s) does not count', (_name, confirmation) => {
    let out: Rendered;
    try {
      out = render(p.input({ confirmations: [confirmation as typeof c] }));
    } catch (e) {
      expect(e).toBeInstanceOf(StonekeepError);
      return;
    }
    expect(manual(out).status).toBe('to_complete');
    expect(out.client.state).toBe('to_complete');
  });

  it('a confirmation of the other project does not count', () => {
    const e = refused(() => render(p.input({ confirmations: [ODRA.confirmation] })));
    expect(e).toBeInstanceOf(StonekeepError);
  });

  it('a report that says "closable" about itself is assessed again', () => {
    const forged = p.report((r) => {
      r['request'] = {
        version: 1,
        decision: 'closable',
        canConfirm: true,
        resources: [],
        nextActions: [],
      };
      r['status'] = 'completed';
    });
    const out = render(
      p.input({ deletion: { project: p.project, caseNumber: p.caseNumber, report: forged } }),
    );
    expect(manual(out).status).toBe('to_complete');
    expect(out.client.state).toBe('to_complete');
  });

  it('a case that was closed does not close a run that is still open', () => {
    const out = render(p.input({ dsar: { project: p.project, case: p.dsar('closed') } }));
    expect(manual(out).status).toBe('to_complete');
    expect(out.client.state).toBe('to_complete');
    expect(visibleText(out.clientHtml)).not.toContain('Zamknięte');
  });

  it('a dry run is a simulation, never closed, and says so on the page', () => {
    const dry = p.report((r) => {
      r['dryRun'] = true;
      for (const x of r['connectors'] as {
        coverage?: { state: string; reason: string }[];
        database?: { dryRun: boolean };
      }[]) {
        if (x.database) x.database.dryRun = true;
        for (const cov of x.coverage ?? [])
          if (cov.state === 'executed') Object.assign(cov, { state: 'planned', reason: 'dry_run' });
      }
    });
    const out = render(
      p.closedInput({ deletion: { project: p.project, caseNumber: p.caseNumber, report: dry } }),
    );
    expect(out.client.simulation).toBe(true);
    expect(out.client.state).toBe('simulation');
    expect(visibleText(out.clientHtml)).toMatch(/Symulacja/i);
    expect(visibleText(out.technicalHtml)).toMatch(/SYMULACJA/);
    expect(
      out.client.items.filter(
        (i) => i.status === 'done' && /usunięcie|zanonimizowanie/.test(i.text),
      ),
    ).toEqual([]);
  });

  it('a flag of dry run on the report but not in the result of the database still gives no "done"', () => {
    const odd = p.report((r) => {
      r['dryRun'] = true;
    });
    const out = render(
      p.closedInput({ deletion: { project: p.project, caseNumber: p.caseNumber, report: odd } }),
    );
    expect(out.client.state).toBe('simulation');
    expect(
      out.client.items.filter(
        (i) => i.status === 'done' && /usunięcie|zanonimizowanie/.test(i.text),
      ),
    ).toEqual([]);
  });

  it('before and after: closing the manual task needs an explicit source of confirmation', () => {
    const before = render(p.input());
    const after = render(p.closedInput());
    expect(manual(before).status).toBe('to_complete');
    expect(before.client.state).toBe('to_complete');
    expect(manual(after)).toMatchObject({
      status: 'done',
      text: 'Wykonano ręcznie i zapisano dowód.',
      confirmation: {
        by: 'osoba prowadząca sprawę',
        on: '2026-12-04',
        evidence: 'zgłoszenie 2026/14 do Przelewy24',
      },
    });
    expect(after.client.state).toBe('closed');
    expect(after.client.openTasks).toEqual([]);
    expect(visibleText(after.clientHtml)).toContain('Zamknięte');
    expect(visibleText(after.clientHtml)).toContain('Wykonane');
    expect(visibleText(after.clientHtml)).toContain('zgłoszenie 2026/14 do Przelewy24');
    // The page names what was not looked at, also when it is closed.
    expect(after.client.scope.notChecked.join('\n')).toMatch(/nie odczytano danych ponownie/);
    expect(after.client.scope.notChecked.join('\n')).toMatch(/kopie zapasowe/);
  });

  it('writes both example reports for the owner of the repository', () => {
    const base = process.env['S'] ? join(process.env['S'], '14-4') : scratch();
    mkdirSync(base, { recursive: true });
    const hashes: string[] = [];
    for (const [name, input] of [
      ['1-przed-potwierdzeniem', p.input()],
      ['2-po-potwierdzeniu', p.closedInput()],
    ] as const) {
      const dir = join(base, name);
      rmSync(dir, { recursive: true, force: true });
      const out = render(input);
      const written = writeFolder(dir, out);
      hashes.push(`${written.manifestSha256}  ${name}/manifest.json`);
      const verified = verifyReportFolder(dir, { expectedManifestSha256: written.manifestSha256 });
      // Integrity is one thing, proof of execution another: the open report is intact, too.
      expect(verified.ok, name).toBe(true);
      expect(verified.limitsPl.join('\n')).toMatch(/nie dowodzą, że dostawca usunął dane/);
    }
    writeFileSync(
      join(base, 'sumy-manifestow.txt'),
      `Sumy SHA-256 plików manifest.json. Syntetyczne dane (Sklep Wisła), nie dowód wykonania.\n${hashes.join('\n')}\n`,
    );
    expect(existsSync(join(base, '2-po-potwierdzeniu', 'raport.html'))).toBe(true);
  });
});

describe('a missing step, an old schema or an unknown state shows "do uzupełnienia"', () => {
  const p = WISLA;
  const none = (r: Rendered) => r.client.items.filter((i) => i.status === 'done');

  it('a report of 0.9.0 (no id, no coverage, no list of left-over tables)', () => {
    const out = render(p.oldInput({ confirmations: [{ ...p.confirmation, report: 'run-x' }] }));
    expect(out.technical.runId).toBeNull();
    expect(out.client.state).toBe('to_complete');
    expect(out.client.openTasks.map((t) => t.text).join('\n')).toMatch(/starszej wersji narzędzia/);
    expect(out.client.items.some((i) => i.status === 'to_complete')).toBe(true);
    // Nothing of what 0.9.0 did not record is "checked, not there".
    expect(out.client.items.some((i) => /nie ma tu danych/.test(i.text))).toBe(false);
    expect(out.client.items.find((i) => i.system === 'Przelewy24')?.status).toBe('to_complete');
    expect(out.technical.resources.filter((r) => r.state === 'unknown').length).toBeGreaterThan(0);
    expect(visibleText(out.clientHtml)).toContain('Do uzupełnienia');
    expect(visibleText(out.clientHtml)).not.toContain('Zamknięte');
  });

  it('no deletion report, no case, no review: all three are asked for', () => {
    const out = render({ ...p.input(), deletion: undefined, dsar: undefined, review: undefined });
    expect(out.client.state).toBe('to_complete');
    const tasks = out.client.openTasks.map((t) => t.text).join('\n');
    expect(tasks).toMatch(/Dołącz raport z wykonania/);
    expect(tasks).toMatch(/Dołącz sprawę/);
    expect(out.client.scope.notChecked.join('\n')).toMatch(/Zmiany w spisie danych/);
    expect(out.technical.runId).toBeNull();
  });

  const odd: [string, (r: Record<string, unknown>) => void][] = [
    ['unknown state', (r) => (cvg(r, 1, 0)['state'] = 'quantum')],
    ['state with a reason that does not belong to it', (r) => (cvg(r, 1, 0)['reason'] = 'dry_run')],
    ['executed without a count', (r) => (cvg(r, 1, 0)['count'] = null)],
    ['negative count', (r) => (cvg(r, 1, 0)['count'] = -1)],
    ['count as text', (r) => (cvg(r, 1, 0)['count'] = '3')],
    ['no match with a count above 0', (r) => (cvg(r, 1, 3)['count'] = 5)],
    ['coverage that is not a list', (r) => (conn(r, 1)['coverage'] = { all: 'done' })],
    ['unknown connector status', (r) => (conn(r, 1)['status'] = 'ok-ish')],
    [
      'connector that is not an object',
      (r) =>
        ((r['connectors'] as unknown[])[1] = { connector: 'stripe', type: 'stripe', status: null }),
    ],
    ['dryRun as text', (r) => (r['dryRun'] = 'false')],
    ['no dryRun', (r) => delete r['dryRun']],
    ['no start time', (r) => delete r['startedAt']],
  ];
  it.each(odd)('%s: nothing is done, nothing is closed', (_name, tweak) => {
    const out = render(
      p.closedInput({
        deletion: { project: p.project, caseNumber: p.caseNumber, report: p.report(tweak) },
      }),
    );
    expect(out.client.state).not.toBe('closed');
    expect(visibleText(out.clientHtml)).not.toContain('Zamknięte');
    // The step that was altered must not be shown as settled by what it says now.
    const stripe = out.client.items.filter((i) => i.system === 'Stripe');
    expect(
      stripe.some((i) => i.status === 'to_complete') ||
        out.client.state === 'simulation' ||
        out.client.openTasks.length > 0,
    ).toBe(true);
  });

  it('a review rule that this version does not know is a question, not silence', () => {
    const review = {
      version: 1 as const,
      ok: true,
      findings: [{ rule: 'time-travel' as never, fieldId: `${p.tables[0]}.x`, blocking: false }],
    };
    const out = render(p.input({ review: { project: p.project, result: review } }));
    expect(out.client.changes.map((c) => c.text)).toContain('Nierozpoznana zmiana w spisie danych');
  });

  it('a review or a case of a version this one does not know is refused or open, never closed', () => {
    for (const mix of [
      { review: { project: p.project, result: { version: 2, ok: true, findings: [] } as never } },
      { dsar: { project: p.project, case: { ...p.dsar('closed'), version: 2 } as never } },
      { dsar: { project: p.project, case: { ...p.dsar('closed'), events: [] } as never } },
    ]) {
      let out: Rendered | undefined;
      try {
        out = render(p.closedInput(mix));
      } catch (e) {
        expect(e).toBeInstanceOf(StonekeepError);
      }
      if (out) expect(out.client.state).not.toBe('closed');
    }
  });

  it('the page treats an unknown status or state as "do uzupełnienia"', () => {
    const base = render(p.closedInput());
    const odd: ClientReport = {
      ...base.client,
      state: 'quantum' as never,
      items: [
        { label: 'Coś', system: 'sklep', status: 'quantum' as never, text: 'x' },
        { label: '', system: '', status: undefined as never, text: '' },
      ],
    };
    const text = visibleText(renderClientReportHtml(odd));
    expect(text).toContain('Do uzupełnienia');
    expect(text).not.toContain('Zamknięte');
    expect(text).not.toContain('Wykonane');
  });

  it('a closed report keeps nothing that says "do uzupełnienia"', () => {
    const out = render(p.closedInput());
    expect(none(out).length).toBe(
      out.client.items.length - out.client.items.filter((i) => i.status === 'kept').length,
    );
    expect(visibleText(out.clientHtml)).toMatch(/do uzupełnienia: 0/);
  });
});

describe('a count that was not measured is never printed as 0', () => {
  it('appendix: null stays null in JSON and "nie policzono" on the page; a real 0 stays 0', () => {
    const out = render(WISLA.closedInput());
    const rows = new Map(
      out.technical.resources.map((r) => [`${r.connector}/${r.resource}`, r.count]),
    );
    expect(rows.get('przelewy24/transaction')).toBeNull();
    expect(rows.get('stripe/tax_id')).toBe(0);
    expect(out.technicalJson).toMatch(
      /"resource": "transaction",\s+"state": "manual_required",\s+"reason": "no_erase_api",\s+"count": null/,
    );

    const d = dom(out.technicalHtml);
    const table = Array.from(d.querySelectorAll('table')).find((t) =>
      /Zasoby/.test(t.querySelector('caption')?.textContent ?? ''),
    )!;
    const cells = new Map(
      Array.from(table.querySelectorAll('tbody tr')).map((tr) => {
        const td = Array.from(tr.querySelectorAll('td')).map((x) => x.textContent ?? '');
        return [`${td[0]}/${td[1]}`, td[4]];
      }),
    );
    expect(cells.get('przelewy24/transaction')).toBe('nie policzono');
    expect(cells.get('stripe/tax_id')).toBe('0');
    for (const r of out.technical.resources) {
      const cell = cells.get(`${r.connector}/${r.resource}`);
      expect(cell === '0' && r.count === null, `${r.connector}/${r.resource}`).toBe(false);
    }
  });

  it('from a report of 0.9.0 and from an unreadable database result, no count is invented', () => {
    for (const input of [
      WISLA.oldInput(),
      WISLA.input({
        deletion: {
          project: WISLA.project,
          caseNumber: WISLA.caseNumber,
          report: WISLA.report((r) => (conn(r, 0)['database'] = { dryRun: false, steps: 'many' })),
        },
      }),
    ]) {
      const out = render(input);
      for (const r of out.technical.resources)
        if (r.state === 'unknown' && r.reason !== 'still_present')
          expect(r.count, r.resource).toBeNull();
      expect(out.client.state).toBe('to_complete');
    }
  });

  it('the client page has no number of records at all', () => {
    const out = render(WISLA.closedInput());
    const text = visibleText(out.clientHtml);
    // Dates, the case number, the tally and a reference are allowed; a count of someone's records is not.
    const stripped = text
      .replace(/\d{4}-\d{2}-\d{2}/g, '')
      .replace(WISLA.caseNumber, '')
      .replace(/2026\/\d+/g, '')
      .replace(/Pozycje: \d+; do uzupełnienia: \d+, zachowane: \d+, wykonane: \d+\./, '')
      .replace(/Strona \d+ z \d+/, '');
    expect(stripped).not.toMatch(/\b\d+ (?:rekord|wiersz|zapis|transakcj|klient)/i);
  });
});

describe('a single changed byte is found by verify', () => {
  const dir = join(scratch(), 'folder');
  const out = render(WISLA.closedInput());
  const written = writeFolder(dir, out);
  const names = [...written.manifest.files.map((f) => f.path), 'manifest.json'];

  it('an intact folder is ok, and says what that does not prove', () => {
    const v = verifyReportFolder(dir, { expectedManifestSha256: written.manifestSha256 });
    expect(v.ok).toBe(true);
    expect(v.problems).toEqual([]);
    expect(v.limitsPl.join('\n')).toMatch(/nie dowodzą, kto przygotował/);
    expect(v.limitsPl.join('\n')).toMatch(/nie dowodzą, że dostawca usunął dane/);
    const inside = verifyReportFolder(dir);
    expect(inside.ok).toBe(true);
    expect(inside.limitsPl.join('\n')).toMatch(/poza tym folderem/);
  });

  for (const name of names) {
    it(`${name}: first, middle and last byte`, () => {
      const file = join(dir, name);
      const original = readFileSync(file);
      try {
        for (const at of [0, Math.floor(original.length / 2), original.length - 1]) {
          const changed = Buffer.from(original);
          changed[at] = (changed[at] as number) ^ 0x01;
          writeFileSync(file, changed);
          const withHash = verifyReportFolder(dir, {
            expectedManifestSha256: written.manifestSha256,
          });
          expect(withHash.ok, `${name}@${at}`).toBe(false);
          if (name !== 'manifest.json')
            expect(withHash.problems, `${name}@${at}`).toContainEqual({
              code: 'changed_file',
              path: name,
            });
          // Without the sum from outside the folder a file is still found; the manifest itself may not be.
          if (name !== 'manifest.json')
            expect(verifyReportFolder(dir).ok, `${name}@${at}`).toBe(false);
        }
      } finally {
        writeFileSync(file, original);
      }
      expect(verifyReportFolder(dir, { expectedManifestSha256: written.manifestSha256 }).ok).toBe(
        true,
      );
    });
  }

  it('a changed manifest is found without an outside sum, too, unless it still fits', () => {
    const file = join(dir, 'manifest.json');
    const original = readFileSync(file);
    const undetected: number[] = [];
    try {
      for (let at = 0; at < original.length; at += 1) {
        const changed = Buffer.from(original);
        changed[at] = (changed[at] as number) ^ 0x01;
        writeFileSync(file, changed);
        if (verifyReportFolder(dir).ok) undetected.push(at);
      }
    } finally {
      writeFileSync(file, original);
    }
    expect(undetected).toEqual([]);
  });

  it('a file that is missing, added, longer or replaced by a folder', () => {
    const copy = join(scratch(), 'copy');
    writeFolder(copy, out);
    unlinkSync(join(copy, 'raport.json'));
    expect(verifyReportFolder(copy).problems).toContainEqual({
      code: 'missing_file',
      path: 'raport.json',
    });

    const more = join(scratch(), 'more');
    writeFolder(more, out);
    writeFileSync(join(more, 'dodatkowy.txt'), 'x');
    expect(verifyReportFolder(more).problems).toContainEqual({
      code: 'extra_file',
      path: 'dodatkowy.txt',
    });

    const longer = join(scratch(), 'longer');
    writeFolder(longer, out);
    appendFileSync(join(longer, 'raport.html'), ' ');
    expect(verifyReportFolder(longer).problems).toContainEqual({
      code: 'changed_file',
      path: 'raport.html',
    });
  });

  it('a folder that holds no manifest or a manifest that points outside is not ok', () => {
    const empty = scratch();
    expect(verifyReportFolder(empty).ok).toBe(false);
    const evil = join(scratch(), 'evil');
    writeFolder(evil, out);
    const m = JSON.parse(readFileSync(join(evil, 'manifest.json'), 'utf8')) as ReportManifest;
    m.files.push({ path: '../outside.txt', size: 1, sha256: 'a'.repeat(64) });
    writeFileSync(join(evil, 'manifest.json'), JSON.stringify(m));
    const v = verifyReportFolder(evil);
    expect(v.ok).toBe(false);
    expect(v.problems).toContainEqual({ code: 'unsafe_path', path: '../outside.txt' });
  });
});

describe('text from the input stays text (parsed with jsdom)', () => {
  for (const p of [WISLA, ODRA]) {
    it(`${p.key}: hostile names, labels, evidence, project and case number`, () => {
      const out = render(hostileInput(p));
      expect(structureProblems(out.clientHtml), 'client page').toEqual([]);
      expect(structureProblems(out.technicalHtml), 'technical page').toEqual([]);
      // The payload is visible as words, not removed and not active.
      const client = visibleText(out.clientHtml);
      expect(client).toContain(`<script>alert('${p.key}')</script>`);
      const technical = visibleText(out.technicalHtml);
      expect(technical).toContain(`<img src=x onerror=alert('${p.key}')>`);
      // JSON is data: it must round-trip to the same strings.
      expect(JSON.parse(out.clientJson) as unknown).toEqual(out.client);
      expect(JSON.parse(out.technicalJson) as unknown).toEqual(out.technical);
    });
  }

  it('the title of both pages is text', () => {
    const out = render(hostileInput(WISLA));
    expect(dom(out.technicalHtml).title).toContain('<img src=x');
    expect(dom(out.clientHtml).title).toBe('Raport zmian i realizacji wniosku');
  });

  it('formulas stay text; a cell starting with = + - @ is not made into a link', () => {
    const out = render(hostileInput(WISLA));
    const d = dom(out.clientHtml);
    expect(d.querySelectorAll('a, [href]').length).toBe(0);
    expect(visibleText(out.clientHtml)).toContain('=HYPERLINK(');
  });

  it('the pages hold no invisible or reordering characters', () => {
    const bidi = PAYLOADS.bidi();
    const input = WISLA.closedInput({
      client: bidi,
      project: bidi,
      caseNumber: `${WISLA.caseNumber}${bidi}`,
    });
    const out = render({
      ...input,
      deletion: { project: bidi, caseNumber: `${WISLA.caseNumber}${bidi}`, report: WISLA.report() },
      dsar: input.dsar
        ? { project: bidi, case: { ...input.dsar.case, id: `${WISLA.caseNumber}${bidi}` } }
        : undefined,
      review: input.review ? { project: bidi, result: input.review.result } : undefined,
      labels: { ...input.labels, project: bidi },
    });
    const bad =
      /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
    expect(out.clientHtml, 'client page').not.toMatch(bad);
    expect(out.technicalHtml, 'technical page').not.toMatch(bad);
  });

  it('the name in the margin box of a printed page cannot break out of its string', () => {
    for (const caseNumber of [
      'a'.repeat(79) + '"',
      'a'.repeat(78) + '<>',
      'a'.repeat(77) + '\\"x',
      `${'ż'.repeat(79)}'`,
    ]) {
      const out = render(
        WISLA.closedInput({
          caseNumber,
          deletion: { project: WISLA.project, caseNumber, report: WISLA.report() },
          dsar: undefined,
        }),
      );
      const css = dom(out.clientHtml).querySelector('style')?.textContent ?? '';
      const strings = css.match(/content:"(?:[^"\\\n]|\\.)*"/g) ?? [];
      expect(css.match(/content:"/g)?.length, caseNumber).toBe(strings.length);
      // A string that swallowed the next declaration was not closed where it was meant to be.
      for (const s of strings) expect(s, caseNumber).not.toMatch(/;font:|\}/);
    }
  });

  it('a very long Polish name neither breaks the structure nor leaks into the title', () => {
    const out = render(WISLA.closedInput({ client: LONG.slice(0, 6000) }));
    expect(structureProblems(out.clientHtml)).toEqual([]);
    expect(dom(out.clientHtml).title).toBe('Raport zmian i realizacji wniosku');
  });

  it('the same for the renderers alone, given a model with markup in every field', () => {
    const t = 'x';
    const evil = (s: string) => `<img src=x onerror=alert(1)>${s}"><script>alert(1)</script>`;
    const client: ClientReport = {
      version: 1,
      kind: 'client',
      simulation: true,
      title: evil('t'),
      client: evil('c'),
      project: evil('p'),
      caseNumber: evil('n'),
      createdOn: evil('d'),
      state: 'to_complete',
      results: [{ right: evil(t), result: evil(t), fulfilled: false, reason: evil(t) }],
      erasureRequested: true,
      interim: { text: evil(t), promised: evil(t), promisePassed: true },
      openCount: 1,
      changesCompared: true,
      changes: [{ text: evil(t), question: evil(t) }],
      items: [
        {
          label: evil(t),
          system: evil(t),
          status: 'done',
          text: evil(t),
          confirmation: { by: evil(t), on: evil(t), evidence: evil(t) },
        },
      ],
      decisions: [{ what: evil(t), by: evil(t), on: evil(t) }],
      scope: { checked: [evil(t)], notChecked: [evil(t)] },
      openTasks: [{ text: evil(t), owner: evil(t), due: evil(t) }],
      roles: [{ role: evil(t), task: evil(t) }],
      nextDate: { on: evil(t), meaning: evil(t) },
    };
    const technical: TechnicalAppendix = {
      version: 1,
      kind: 'technical',
      simulation: true,
      project: evil('p'),
      caseNumber: evil('n'),
      runId: evil('r'),
      tool: { name: evil('n'), version: evil('v') },
      commit: evil('c'),
      dataMap: { version: 1, sha256: evil('m') },
      policy: { version: 1, sha256: evil('p') },
      connectors: [{ name: evil(t), type: evil(t), checkedAgainst: evil(t) }],
      resources: [
        { connector: evil(t), resource: evil(t), state: evil(t), reason: evil(t), count: 1 },
      ],
      interim: { sentOn: evil(t), promised: evil(t), sourceUrl: evil(t) },
      changesCompared: true,
      reviewFindings: [{ rule: evil(t), fieldId: evil(t), blocking: true }],
      howToVerify: [evil(t)],
    };
    expect(structureProblems(renderClientReportHtml(client))).toEqual([]);
    expect(structureProblems(renderTechnicalAppendixHtml(technical))).toEqual([]);
  });
});

describe('status is in the text, not only in class names or colour', () => {
  const words = {
    to_complete: 'Do uzupełnienia',
    not_done: 'Nie wykonano',
    kept: 'Zachowane',
    done: 'Wykonane',
    // checked, and nothing of the person was there: not work that was done
    nothing: 'Nie było danych',
  } as const;
  const rank = { to_complete: 0, not_done: 1, kept: 2, done: 3 } as const;

  it('every item row carries its word, with classes, styles and shapes taken away', () => {
    const out = render(WISLA.input({ approvals: WISLA.approvals }));
    const d = dom(out.clientHtml);
    each(d.querySelectorAll('style'), (e) => e.remove());
    each(d.querySelectorAll('[class]'), (e) => e.removeAttribute('class'));
    each(d.querySelectorAll('[style]'), (e) => e.removeAttribute('style'));
    each(d.querySelectorAll('[aria-hidden]'), (e) => e.remove());
    const rows = Array.from(
      d.querySelector('[aria-labelledby="s-items"] table')!.querySelectorAll('tbody tr'),
    );
    const expected = [...out.client.items].sort((a, b) => rank[a.status] - rank[b.status]);
    expect(rows.length).toBe(expected.length);
    expect(
      new Set(expected.map((i) => i.status)).size,
      'the fixture must show all three words',
    ).toBe(3);
    rows.forEach((row, i) => {
      const item = expected[i]!;
      const text = row.textContent ?? '';
      const word = words[item.nothing ? 'nothing' : item.status];
      expect(text, item.label).toContain(word);
      for (const other of Object.values(words).filter((w) => w !== word))
        expect(text.split(other).length - 1, `${item.label}: ${other}`).toBe(0);
    });
  });

  it('the overall state is a word in the text', () => {
    const closed = render(WISLA.closedInput()).clientHtml;
    const open = render(WISLA.input()).clientHtml;
    const sim = render(WISLA.input({ demonstration: true })).clientHtml;
    const box = (html: string) => dom(html).querySelector('[role="group"]')?.textContent ?? '';
    expect(box(closed)).toContain('Zamknięte');
    expect(box(open)).toContain('Do uzupełnienia');
    expect(box(sim)).toContain('Symulacja');
    expect(visibleText(sim)).toMatch(/nie dokument wykonania|nie nadaje się jako dokument sprawy/i);
  });

  it('a simulation is marked in the model, in the JSON and in the manifest', () => {
    const out = render(WISLA.closedInput({ demonstration: true }));
    expect(out.client.simulation).toBe(true);
    expect(out.technical.simulation).toBe(true);
    expect(out.client.state).toBe('simulation');
    const dir = join(scratch(), 'sim');
    expect(writeFolder(dir, out).manifest.simulation).toBe(true);
    expect(verifyReportFolder(dir).ok).toBe(true);
  });

  it('the JSON carries the version and a state in words that a program can read', () => {
    const out = render(WISLA.closedInput());
    const c = JSON.parse(out.clientJson) as ClientReport;
    const t = JSON.parse(out.technicalJson) as TechnicalAppendix;
    expect([c.version, t.version]).toEqual([REPORT_VERSION, REPORT_VERSION]);
    expect(['closed', 'to_complete', 'simulation']).toContain(c.state);
    expect(c.items.every((i) => ['done', 'kept', 'to_complete'].includes(i.status))).toBe(true);
  });
});
