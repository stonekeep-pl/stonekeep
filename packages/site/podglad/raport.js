/**
 * Opens a report folder made by `stonekeep report create`. The check of the sums is the one of the CLI.
 * The page in the folder is never shown: only texts of the checked JSON model leave this module.
 */
import * as z from '../../core/node_modules/zod/index.js';
import { changeStateWord, renderChangeReportHtml } from '../../connectors/src/report/change-html.ts';
import { renderClientReportHtml } from '../../connectors/src/report/client-html.ts';
import { verifyReportFolder } from '../../connectors/src/report/manifest.ts';
import { napelnij, readFileSync } from './zamiast/fs.js';
import { policz } from './zamiast/crypto.js';

export const MAKS_PLIK = 4 * 1024 * 1024;
export const MAKS_PLIKOW = 40;
const KORZEN = '/raport';

const t = z.string().max(4000);
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const lista = (x) => z.array(x).max(2000);
/** `ClientReport` of packages/connectors/src/report/types.ts, version 1. */
const model = z
  .object({
    version: z.literal(1),
    kind: z.literal('client'),
    simulation: z.boolean(),
    title: t,
    client: t,
    issuer: t.optional(),
    project: t,
    caseNumber: t,
    createdOn: data,
    state: z.enum(['closed', 'closed_unfulfilled', 'to_complete', 'simulation']),
    results: lista(
      z.object({ right: t, result: t, fulfilled: z.boolean(), reason: t.nullable() }).strict(),
    ),
    interim: z.object({ text: t, promised: t, promisePassed: z.boolean() }).strict().nullable(),
    openCount: z.number().int().nonnegative(),
    changesCompared: z.boolean(),
    changes: lista(z.object({ text: t, question: t.nullable() }).strict()),
    erasureRequested: z.boolean(),
    items: lista(
      z
        .object({
          label: t,
          system: t,
          status: z.enum(['done', 'kept', 'not_done', 'to_complete']),
          unknown: z.literal(true).optional(),
          nothing: z.literal(true).optional(),
          text: t,
          confirmation: z.object({ by: t, on: t, evidence: t }).strict().optional(),
        })
        .strict(),
    ),
    decisions: lista(z.object({ what: t, by: t, on: t }).strict()),
    scope: z.object({ checked: lista(t), notChecked: lista(t) }).strict(),
    openTasks: lista(z.object({ text: t, owner: t, due: data.nullable() }).strict()),
    roles: lista(z.object({ role: t, task: t }).strict()),
    nextDate: z.object({ on: data, meaning: t }).strict().nullable(),
  })
  .strict()
  // a report that calls itself closed while tasks are open must not be believed
  .refine((r) => r.openCount === r.openTasks.length)
  .refine((r) => !r.state.startsWith('closed') || r.openCount === 0);

const pole = z
  .object({
    name: t,
    what: t,
    table: t.nullable(),
    file: t,
    line: z.number().int().nonnegative(),
    decision: z
      .object({
        purpose: t,
        owner: t,
        recipients: lista(t).nullable(),
        on: data.nullable(),
        reviewBy: data.nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();
/** `ChangeReport` of the same file, version 1. */
const zmiana = z
  .object({
    version: z.literal(1),
    kind: z.literal('change'),
    simulation: z.boolean(),
    title: t,
    client: t,
    issuer: t.optional(),
    project: t,
    reference: t.nullable(),
    createdOn: data,
    comparedWith: z.object({ label: t, on: data.nullable() }).strict(),
    firstList: z.boolean(),
    state: z.enum(['incomplete', 'to_decide', 'decided', 'no_change']),
    openCount: z.number().int().nonnegative(),
    added: lista(pole),
    removed: lista(pole),
    other: lista(z.object({ text: t, question: t.nullable() }).strict()),
    gaps: lista(t),
    toCheck: z
      .object({
        total: z.number().int().nonnegative(),
        fields: lista(
          z
            .object({
              name: t,
              table: t.nullable(),
              file: t,
              line: z.number().int().nonnegative(),
              why: t,
            })
            .strict(),
        ),
      })
      .strict(),
    notRead: z
      .object({
        total: z.number().int().nonnegative(),
        places: lista(z.object({ file: t, line: z.number().int().nullable(), what: t }).strict()),
      })
      .strict(),
    scope: z.object({ checked: lista(t), notChecked: lista(t) }).strict(),
    proof: z
      .object({
        tool: z.object({ name: t, version: t }).strict(),
        commit: t.nullable(),
        dataMap: t.nullable(),
        policy: t.nullable(),
      })
      .strict(),
  })
  .strict()
  // the number and the state must follow from what is listed
  .refine(
    (r) =>
      r.openCount ===
      r.added.filter((f) => f.decision === null).length + r.other.filter((o) => o.question).length,
  )
  .refine((r) => r.toCheck.total >= r.toCheck.fields.length)
  .refine((r) => r.notRead.total >= r.notRead.places.length)
  .refine((r) => r.state === 'incomplete' || (r.gaps.length === 0 && r.state === stanZmiany(r)));
const stanZmiany = (r) =>
  r.openCount > 0
    ? 'to_decide'
    : r.added.length + r.removed.length + r.other.length === 0
      ? 'no_change'
      : 'decided';

const RODZAJE = [
  {
    plik: 'raport-zmiany.json',
    strona: 'raport-zmiany.html',
    rodzaj: 'change',
    schemat: zmiana,
    rysuj: renderChangeReportHtml,
    // the heading of the page and of this view are one text
    slowo: changeStateWord,
  },
  {
    plik: 'raport-dla-klienta.json',
    strona: 'raport-dla-klienta.html',
    rodzaj: 'client',
    schemat: model,
    rysuj: renderClientReportHtml,
  },
];

/** Only names that a report can have. Everything else stays closed. */
export function odrzuconeNazwy(pliki) {
  return pliki
    .filter((p) => !/\.(?:json|html)$/i.test(p.sciezka) || p.rozmiar > MAKS_PLIK)
    .map((p) => p.sciezka);
}

const tekst = (sciezka) => readFileSync(`${KORZEN}/${sciezka}`, 'utf8');

export async function otworzRaport(pliki, suma) {
  napelnij(KORZEN, pliki);
  await policz(pliki.map((p) => readFileSync(`${KORZEN}/${p.path}`)));
  const wynik = verifyReportFolder(KORZEN, suma ? { expectedManifestSha256: suma } : {});
  const kody = new Set(wynik.problems.map((p) => p.code));
  const baza = {
    problemy: wynik.problems.slice(0, 50),
    suma: wynik.manifestSha256,
    zSuma: Boolean(suma),
    granice: wynik.limitsPl,
  };
  if (kody.has('unsupported_version')) return { ...baza, stan: 'wersja' };
  if (wynik.manifestSha256 === null || kody.has('invalid_manifest'))
    return { ...baza, stan: 'manifest' };

  const nazwy = new Set(pliki.map((p) => p.path));
  const rodzaj = RODZAJE.find((r) => nazwy.has(r.plik));
  let dane;
  try {
    dane = JSON.parse(tekst(rodzaj.plik));
  } catch {
    return { ...baza, stan: 'nieczytelny' };
  }
  if (dane?.kind === rodzaj.rodzaj && dane.version !== 1) return { ...baza, stan: 'wersja' };
  const sprawdzone = rodzaj.schemat.safeParse(dane);
  if (!sprawdzone.success) return { ...baza, stan: 'nieczytelny' };

  // The sums may fit and the page still say something else than the data: somebody changed the page and
  // wrote a new manifest, or another version of the program drew it.
  let strona = 'brak';
  try {
    strona = tekst(rodzaj.strona) === rodzaj.rysuj(sprawdzone.data) ? 'zgodna' : 'inna';
  } catch {
    // the folder has no page: nothing to compare
  }
  return { ...baza, stan: wynik.ok ? 'zgodny' : 'zmieniony', strona, raport: { ...sprawdzone.data, slowo: rodzaj.slowo?.(sprawdzone.data) } };
}
