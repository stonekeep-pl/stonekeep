/**
 * The Polish capability table, rendered from the connectors' declarations (see `capabilities.ts`).
 * One row model feeds both outputs (Markdown for the docs, an HTML fragment for the site), so the
 * two cannot disagree. Pure: no I/O, same input gives the same text.
 */
import { countAssumptions } from './assumptions.js';
import {
  OPERATIONS,
  type Operation,
  type OperationSupport,
  type PluginCapabilities,
} from './capabilities.js';

export interface CapabilityInput {
  /** Plugin type, the same identifier as in `stonekeep.connector.yaml`. */
  type: string;
  /** Undefined for a plugin written before declarations existed. */
  capabilities?: PluginCapabilities | undefined;
}

export type CellState = 'automatic' | 'manual' | 'api_only' | 'not_documented' | 'unknown';

export interface CapabilityCell {
  state: CellState;
  stateLabel: string;
  verified: OperationSupport['verified'];
  /** What the implementation was run against; null when there is nothing to say. */
  verifiedLabel: string | null;
  notePl: string | null;
}

export interface ResourceRow {
  resource: string;
  labelPl: string;
  cells: Record<Operation, CapabilityCell>;
  /** Nothing is known about any operation; shown as one sentence, not as a row of identical cells. */
  allUnknown: boolean;
}

export interface ProviderModel {
  type: string;
  labelPl: string;
  /** False when the plugin has no declaration. */
  declared: boolean;
  resources: ResourceRow[];
  matching: {
    field: string;
    trust: 'exact' | 'probable' | 'none';
    trustLabel: string;
    notePl: string;
  }[];
  dryRunText: string;
  permissions: string[];
  docs: { url: string; checkedOn: string }[];
  limitsPl: string[];
}

export const STATE_LABELS: Record<CellState, string> = {
  automatic: 'Automatycznie',
  manual: 'Ręcznie',
  api_only: 'API dostawcy na to pozwala, Stonekeep jeszcze nie',
  not_documented: 'Dostawca nie opisuje takiej możliwości',
  unknown: 'Nie wiadomo',
};

export const OPERATION_LABELS: Record<Operation, string> = {
  search: 'Wyszukiwanie',
  export: 'Eksport danych',
  restrict: 'Ograniczenie przetwarzania',
  unsubscribe: 'Wypisanie z wiadomości',
  erase: 'Usunięcie danych',
  confirm: 'Potwierdzenie zmiany',
  manual: 'Krok ręczny',
};

const VERIFIED_LABELS: Record<OperationSupport['verified'], string> = {
  none: 'nie sprawdzono na żadnym API',
  mock: 'tylko na atrapie API, co nic nie mówi o prawdziwym dostawcy',
  sandbox: 'na środowisku testowym dostawcy',
  production: 'na produkcyjnym API dostawcy',
};

const TRUST_LABELS: Record<'exact' | 'probable' | 'none', string> = {
  exact: 'Dokładne (identyfikator dostawcy lub dokładny klucz)',
  probable: 'Prawdopodobne (wymaga potwierdzenia przez człowieka)',
  none: 'Bez pewności (decyzja należy do człowieka)',
};

const DRY_RUN_TEXT: Record<PluginCapabilities['dryRun'], string> = {
  reads_only:
    'Próba bez zmian (dry run) wywołuje API dostawcy tylko do odczytu i niczego nie zapisuje.',
  no_calls: 'Próba bez zmian (dry run) w ogóle nie wywołuje dostawcy.',
};

export const GDPR_ROLE_PL =
  'Stonekeep nie rozstrzyga, czy dostawca jest podmiotem przetwarzającym, czy odrębnym administratorem. Zależy to od umowy i usługi, a ocena należy do osoby odpowiedzialnej.';

export const LEGEND_PL =
  'Każda komórka mówi to samo słowami: czy krok wykonuje Stonekeep automatycznie, czy robi go człowiek, ' +
  'czy API dostawcy go przewiduje, a Stonekeep jeszcze go nie obsługuje, oraz na czym sprawdzono implementację. ' +
  'Wypisanie z wiadomości nie jest usunięciem danych: rekord zostaje. Atrapa API pokazuje tylko, jak reaguje kod Stonekeep ' +
  'na zaplanowane odpowiedzi, nie jak działa prawdziwy dostawca.';

function cellOf(s: OperationSupport | undefined, operation: Operation): CapabilityCell {
  const support: OperationSupport = s ?? { api: 'unknown', implemented: false, verified: 'none' };
  let state: CellState;
  if (support.implemented) state = operation === 'manual' ? 'manual' : 'automatic';
  else if (support.api === 'documented') state = 'api_only';
  else if (support.api === 'not_documented') state = 'not_documented';
  else state = 'unknown';
  // Never hide a mock: any verification other than "none" is stated. For an implemented
  // automatic step "none" is stated too, so a missing check is visible.
  const showVerified =
    support.implemented && (state === 'automatic' || support.verified !== 'none');
  return {
    state,
    stateLabel: STATE_LABELS[state],
    verified: support.verified,
    verifiedLabel: showVerified ? VERIFIED_LABELS[support.verified] : null,
    notePl: support.notePl ?? null,
  };
}

/** Shared row model; providers are sorted by type, resources keep their declared order. */
export function buildCapabilityModel(inputs: readonly CapabilityInput[]): ProviderModel[] {
  return [...inputs]
    .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : 0))
    .map(({ type, capabilities: c }): ProviderModel => {
      if (!c)
        return {
          type,
          labelPl: type,
          declared: false,
          resources: [],
          matching: [],
          dryRunText: '',
          permissions: [],
          docs: [],
          limitsPl: [],
        };
      return {
        type,
        labelPl: c.labelPl,
        declared: true,
        resources: c.resources.map((r) => {
          const cells = Object.fromEntries(
            OPERATIONS.map((op) => [op, cellOf(r.operations[op], op)]),
          ) as Record<Operation, CapabilityCell>;
          return {
            resource: r.resource,
            labelPl: r.labelPl,
            cells,
            allUnknown: OPERATIONS.every((op) => cells[op].state === 'unknown'),
          };
        }),
        matching: c.matching.map((m) => ({
          field: m.field,
          trust: m.trust,
          trustLabel: TRUST_LABELS[m.trust],
          notePl: m.notePl,
        })),
        dryRunText: DRY_RUN_TEXT[c.dryRun],
        permissions: [...c.permissions],
        docs: c.docs.map((d) => ({ url: d.url, checkedOn: d.checkedOn })),
        limitsPl: [...c.limitsPl],
      };
    });
}

export const NO_DECLARATION_PL = 'Nie wiadomo: brak deklaracji';

function unknownPhrase(p: ProviderModel): string | null {
  const names = p.resources.filter((r) => r.allUnknown).map((r) => r.labelPl);
  return names.length ? `Tego Stonekeep nie sprawdza: ${names.join(', ')}.` : null;
}

// ---------- Summary (one line per service) ----------

export interface SummaryRow {
  type: string;
  labelPl: string;
  declared: boolean;
  /** True when an automatic step was run only against a local fake. */
  mockOnly: boolean;
  automatic: string[];
  withPerson: string[];
  outOfScope: string[];
}

export const SUMMARY_COLUMNS = ['Automatycznie', 'Z udziałem człowieka', 'Poza zakresem'] as const;

export const SUMMARY_NOTE_PL =
  'Zestawienie pochodzi wyłącznie z deklaracji w kodzie; to, czego nie wiadomo, pominięto (szczegóły w pełnej tabeli w dokumentacji). ' +
  'Wypisanie z wiadomości to nie usunięcie danych. ' +
  GDPR_ROLE_PL;

/** One sentence above the table, so a mock-only check cannot be missed. */
export function mockNoticePl(rows: readonly SummaryRow[]): string | null {
  const names = rows.filter((r) => r.mockOnly).map((r) => r.labelPl);
  return names.length
    ? `Sprawdzone tylko na atrapie API, nie na prawdziwym dostawcy: ${names.join(', ')}.`
    : null;
}

function groupByResource(items: { resource: string; text: string }[]): string[] {
  const order: string[] = [];
  const map = new Map<string, string[]>();
  for (const i of items) {
    if (!map.has(i.resource)) {
      map.set(i.resource, []);
      order.push(i.resource);
    }
    map.get(i.resource)?.push(i.text);
  }
  return order.map((r) => `${r}: ${(map.get(r) ?? []).join(', ')}`);
}

export function buildSummaryModel(inputs: readonly CapabilityInput[]): SummaryRow[] {
  return buildCapabilityModel(inputs).map((p) => {
    const automatic: { resource: string; text: string }[] = [];
    const withPerson: { resource: string; text: string }[] = [];
    const outOfScope: { resource: string; text: string }[] = [];
    let mockOnly = false;
    for (const r of p.resources) {
      for (const op of OPERATIONS) {
        const c = r.cells[op];
        const name = OPERATION_LABELS[op].toLowerCase();
        if (c.state === 'automatic') {
          if (c.verified === 'mock') mockOnly = true;
          // For erasure the note says what really happens (for example: fields cleared, record stays).
          automatic.push({
            resource: r.labelPl,
            text: op === 'erase' && c.notePl ? `${name} (${c.notePl})` : name,
          });
        } else if (c.state === 'manual')
          withPerson.push({ resource: r.labelPl, text: c.notePl ? `${name}, ${c.notePl}` : name });
        else if (c.state === 'api_only')
          outOfScope.push({
            resource: r.labelPl,
            text: `${name} (API dostawcy pozwala, Stonekeep jeszcze nie)`,
          });
        else if (c.state === 'not_documented')
          outOfScope.push({ resource: r.labelPl, text: `${name} (dostawca tego nie opisuje)` });
      }
      // Found but not erased: the data stays and needs a decision by a person.
      // A manual step already says so: there the provider is asked, and nobody approves keeping.
      if (
        r.cells.search.state === 'automatic' &&
        r.cells.erase.state !== 'automatic' &&
        r.cells.manual.state !== 'manual'
      )
        withPerson.push({
          resource: r.labelPl,
          text: 'pozostaje: potrzebna zatwierdzona podstawa',
        });
    }
    const checks = p.matching
      // `none` means the connector does not search by this field at all, so there is no result to judge.
      .filter((m) => m.trust === 'probable')
      .map(
        (m) =>
          `wyszukiwanie po polu ${m.field}: wynik prawdopodobny, nie dowodzi kompletności; sprawdza człowiek`,
      );
    return {
      type: p.type,
      labelPl: p.labelPl,
      declared: p.declared,
      mockOnly,
      automatic: groupByResource(automatic),
      withPerson: [...groupByResource(withPerson), ...checks],
      outOfScope: groupByResource(outOfScope),
    };
  });
}

export function renderCapabilitySummaryMarkdown(inputs: readonly CapabilityInput[]): string {
  const rows = buildSummaryModel(inputs);
  const mock = mockNoticePl(rows);
  const out: string[] = [...(mock ? [`**${md(mock)}**`, ''] : []), md(SUMMARY_NOTE_PL), ''];
  if (rows.length === 0) return `${out.join('\n')}Brak zadeklarowanych możliwości.\n`;
  out.push(`| Usługa | ${SUMMARY_COLUMNS.join(' | ')} |`, '| --- | --- | --- | --- |');
  const cell = (items: string[]): string => (items.length ? items.map(md).join('; ') : 'Nic');
  for (const r of rows)
    out.push(
      r.declared
        ? `| ${md(r.labelPl)} | ${cell(r.automatic)} | ${cell(r.withPerson)} | ${cell(r.outOfScope)} |`
        : `| ${md(r.labelPl)} | ${md(NO_DECLARATION_PL)} | ${md(NO_DECLARATION_PL)} | ${md(NO_DECLARATION_PL)} |`,
    );
  return `${out.join('\n')}\n`;
}

// ---------- State: what the program does, and how that was checked ----------

export interface StateRow {
  type: string;
  labelPl: string;
  declared: boolean;
  finds: string[];
  exports: string[];
  /** With the note of the declaration: "erases" can mean that fields are emptied and the record stays. */
  erases: string[];
  manual: string[];
  checkedPl: string;
}

/** The oldest and the newest day on which a page of the provider's documentation was read. */
export function documentationReadPl(c: PluginCapabilities | undefined): string | null {
  const days = (c?.docs ?? []).map((d) => d.checkedOn).sort();
  const [first, last = first] = [days[0], days[days.length - 1]];
  if (first === undefined) return null;
  return first === last ? first : `${first} do ${last}`;
}

/**
 * How the connection was checked, in one sentence. The same words stand in the table of the docs
 * and in the technical appendix of a report.
 */
export function howCheckedPl(type: string, c: PluginCapabilities | undefined): string {
  if (!c) return NO_DECLARATION_PL;
  const used = c.resources.flatMap((r) =>
    Object.values(r.operations).flatMap((o) => (o.implemented ? [o.verified] : [])),
  );
  const read = documentationReadPl(c);
  const n = countAssumptions(type);
  const parts = [
    read === null
      ? 'dokumentacja dostawcy: nie porównano'
      : `dokumentacja dostawcy: czytana ${read}` +
        (n
          ? ` (założenia programu: potwierdzonych ${n.confirmed}, sprzecznych i poprawionych ${n.contradicted}, nieopisanych ${n.not_documented}, nieodczytanych ${n.not_readable})`
          : ''),
    used.includes('mock') || c.connectorRan !== undefined
      ? 'atrapa (program udający usługę): tak'
      : 'atrapa: nie',
    c.connectorRan !== undefined
      ? // A run on a test account says where and how much. It is never the bare word "tak".
        `prawdziwe konto: sam program działał ${c.connectorRan
          .map((s) => `${s.on} ${s.wherePl} (${s.scopePl})`)
          .join(' oraz ')}` +
        (c.contractSeen === undefined
          ? ''
          : `, a założenia sprawdzono ${c.contractSeen
              .map((s) => `${s.on} ${s.wherePl} (${s.scopePl})`)
              .join(' oraz ')}`)
      : used.includes('production')
        ? 'prawdziwe konto: tak'
        : used.includes('sandbox')
          ? 'prawdziwe konto: tylko środowisko testowe dostawcy'
          : c.contractSeen === undefined
            ? 'prawdziwe konto: dotąd nie'
            : // The check sent the calls, not the plugin: that difference is said every time.
              `prawdziwe konto: sam program dotąd nie, a same założenia sprawdzono ${c.contractSeen
                .map((s) => `${s.on} ${s.wherePl} (${s.scopePl})`)
                .join(' oraz ')}`,
  ];
  return parts.join('; ');
}

export function buildStateModel(inputs: readonly CapabilityInput[]): StateRow[] {
  return buildCapabilityModel(inputs).map((p) => {
    const of = (op: Operation, state: CellState, withNote: boolean): string[] =>
      p.resources.flatMap((r) => {
        const c = r.cells[op];
        if (c.state !== state) return [];
        return [withNote && c.notePl ? `${r.labelPl} (${c.notePl})` : r.labelPl];
      });
    return {
      type: p.type,
      labelPl: p.labelPl,
      declared: p.declared,
      finds: of('search', 'automatic', false),
      exports: of('export', 'automatic', false),
      erases: of('erase', 'automatic', true),
      manual: of('manual', 'manual', false),
      checkedPl: howCheckedPl(p.type, inputs.find((i) => i.type === p.type)?.capabilities),
    };
  });
}

export const STATE_COLUMNS = [
  'Znajduje',
  'Eksportuje',
  'Usuwa',
  'Krok ręczny dla człowieka',
  'Jak to sprawdzono',
] as const;

export const STATE_NOTE_PL =
  'Żadnej integracji nie sprawdzono dotąd na prawdziwym koncie dostawcy. „Dokumentacja” znaczy: założenia programu porównano z publiczną dokumentacją dostawcy w podanym dniu. „Atrapa” znaczy: testy rozmawiają z programem, który udaje usługę i odpowiada tak, jak opisuje dokumentacja. Krok ręczny zostawia wniosek otwarty, dopóki człowiek go nie potwierdzi.';

export function renderStateMarkdown(inputs: readonly CapabilityInput[]): string {
  const rows = buildStateModel(inputs);
  const out: string[] = [md(STATE_NOTE_PL), ''];
  if (rows.length === 0) return `${out.join('\n')}Brak zadeklarowanych możliwości.\n`;
  out.push(`| Usługa | ${STATE_COLUMNS.join(' | ')} |`, '| --- | --- | --- | --- | --- | --- |');
  const cell = (items: string[]): string => (items.length ? items.map(md).join('; ') : 'Nic');
  for (const r of rows)
    out.push(
      r.declared
        ? `| ${md(r.labelPl)} | ${cell(r.finds)} | ${cell(r.exports)} | ${cell(r.erases)} | ${cell(r.manual)} | ${md(r.checkedPl)} |`
        : `| ${md(r.labelPl)} | ${STATE_COLUMNS.map(() => md(NO_DECLARATION_PL)).join(' | ')} |`,
    );
  return `${out.join('\n')}\n`;
}

// ---------- Markdown ----------

function md(text: string): string {
  return text
    .replace(/\s*\r?\n\s*/g, ' ')
    .replace(/[\\|<>`*_[\]]/g, (ch) => `\\${ch}`)
    .trim();
}

/** Autolink for http(s), so underscores and the like stay as they are; anything else is plain text. */
function mdUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? `<${url.replace(/[<>\s]/g, encodeURIComponent)}>` : md(url);
}

function mdCell(cell: CapabilityCell): string {
  const parts = [`**${md(cell.stateLabel)}**`];
  if (cell.verifiedLabel) parts.push(`sprawdzono: ${md(cell.verifiedLabel)}`);
  if (cell.notePl) parts.push(md(cell.notePl));
  return parts.join('. ');
}

export function renderCapabilityMarkdown(inputs: readonly CapabilityInput[]): string {
  const model = buildCapabilityModel(inputs);
  const out: string[] = [md(LEGEND_PL), ''];
  if (model.length === 0) return `${out.join('\n')}Brak zadeklarowanych możliwości.\n`;
  for (const p of model) {
    out.push(`### ${md(p.labelPl)} (${md(p.type)})`, '');
    if (!p.declared) {
      out.push(`**${md(NO_DECLARATION_PL)}.** Ta wtyczka nie ma deklaracji możliwości.`, '');
      continue;
    }
    const shown = p.resources.filter((r) => !r.allUnknown);
    if (shown.length) {
      const head = ['Rodzaj danych', ...OPERATIONS.map((op) => OPERATION_LABELS[op])];
      out.push(`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`);
      for (const r of shown)
        out.push(
          `| ${[md(r.labelPl), ...OPERATIONS.map((op) => mdCell(r.cells[op]))].join(' | ')} |`,
        );
      out.push('');
    }
    const unk = unknownPhrase(p);
    if (unk) out.push(md(unk), '');
    out.push('**Dopasowanie osoby**', '');
    for (const m of p.matching) out.push(`- ${md(m.field)}: ${md(m.trustLabel)}. ${md(m.notePl)}`);
    out.push('', `**Próba bez zmian.** ${md(p.dryRunText)}`, '');
    out.push(
      `**Uprawnienia danych dostępowych.** ${p.permissions.length ? p.permissions.map(md).join('; ') : 'brak zadeklarowanych'}`,
      '',
    );
    out.push('**Dokumentacja dostawcy**', '');
    for (const d of p.docs) out.push(`- ${mdUrl(d.url)}, sprawdzona ${md(d.checkedOn)}`);
    out.push('', '**Ograniczenia**', '');
    for (const l of p.limitsPl) out.push(`- ${md(l)}`);
    out.push('', `**Rola w rozumieniu RODO.** ${md(GDPR_ROLE_PL)}`, '');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

// ---------- HTML ----------

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const e = escapeHtml;

function htmlId(type: string): string {
  return `cap-${type
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')}`;
}

function htmlCell(cell: CapabilityCell, label: string): string {
  const parts = [
    `<span class="cap-state cap-state-${cell.state.replace(/_/g, '-')}">${e(cell.stateLabel)}</span>`,
  ];
  if (cell.verifiedLabel)
    parts.push(`<span class="cap-verified">Sprawdzono: ${e(cell.verifiedLabel)}</span>`);
  if (cell.notePl) parts.push(`<span class="cap-note">${e(cell.notePl)}</span>`);
  return `<td data-label="${e(label)}">${parts.join(' ')}</td>`;
}

function htmlLink(url: string): string {
  // `z.string().url()` accepts any scheme, so only http(s) becomes a link.
  return /^https?:\/\//i.test(url)
    ? `<a href="${e(url)}" rel="noopener noreferrer">${e(url)}</a>`
    : e(url);
}

export function renderCapabilitySummaryHtml(inputs: readonly CapabilityInput[]): string {
  const rows = buildSummaryModel(inputs);
  const out: string[] = [
    '<div class="cap-root cap-summary-root">',
    ...(mockNoticePl(rows)
      ? [`<p class="cap-warning"><strong>${e(mockNoticePl(rows) ?? '')}</strong></p>`]
      : []),
    `<p class="cap-legend">${e(SUMMARY_NOTE_PL)}</p>`,
  ];
  if (rows.length === 0) out.push('<p class="cap-empty">Brak zadeklarowanych możliwości.</p>');
  else {
    out.push('<table class="cap-table cap-summary">');
    out.push(
      '<caption>Co Stonekeep robi w każdej usłudze: automatycznie, z udziałem człowieka i poza zakresem</caption>',
    );
    out.push('<thead><tr><th scope="col">Usługa</th>');
    for (const c of SUMMARY_COLUMNS) out.push(`<th scope="col">${e(c)}</th>`);
    out.push('</tr></thead><tbody>');
    const list = (items: string[], label: string, cls: string): string =>
      `<td data-label="${e(label)}">${
        items.length
          ? `<ul class="cap-list ${cls}">${items.map((i) => `<li>${e(i)}</li>`).join('')}</ul>`
          : '<span class="cap-none">Nic</span>'
      }</td>`;
    for (const r of rows) {
      out.push(`<tr><th scope="row" data-label="Usługa">${e(r.labelPl)}</th>`);
      if (!r.declared)
        for (const c of SUMMARY_COLUMNS)
          out.push(
            `<td data-label="${e(c)}"><span class="cap-state cap-state-unknown">${e(NO_DECLARATION_PL)}</span></td>`,
          );
      else
        out.push(
          list(r.automatic, SUMMARY_COLUMNS[0], 'cap-list-auto'),
          list(r.withPerson, SUMMARY_COLUMNS[1], 'cap-list-person'),
          list(r.outOfScope, SUMMARY_COLUMNS[2], 'cap-list-out'),
        );
      out.push('</tr>');
    }
    out.push('</tbody></table>');
  }
  out.push('</div>');
  return `${out.join('\n')}\n`;
}

export function renderCapabilityHtml(inputs: readonly CapabilityInput[]): string {
  const model = buildCapabilityModel(inputs);
  const out: string[] = [`<div class="cap-root">`, `<p class="cap-legend">${e(LEGEND_PL)}</p>`];
  if (model.length === 0) out.push('<p class="cap-empty">Brak zadeklarowanych możliwości.</p>');
  for (const p of model) {
    const id = htmlId(p.type);
    out.push(`<section class="cap-provider" aria-labelledby="${id}">`);
    out.push(`<h3 id="${id}">${e(p.labelPl)} <span class="cap-type">(${e(p.type)})</span></h3>`);
    if (!p.declared) {
      out.push(
        `<p class="cap-state cap-state-unknown">${e(NO_DECLARATION_PL)}. Ta wtyczka nie ma deklaracji możliwości.</p>`,
        '</section>',
      );
      continue;
    }
    const shown = p.resources.filter((r) => !r.allUnknown);
    if (shown.length) {
      out.push('<table class="cap-table">');
      out.push(
        `<caption>${e(`Co Stonekeep robi w usłudze ${p.labelPl}, osobno dla każdego rodzaju danych`)}</caption>`,
      );
      out.push('<thead><tr><th scope="col">Rodzaj danych</th>');
      for (const op of OPERATIONS) out.push(`<th scope="col">${e(OPERATION_LABELS[op])}</th>`);
      out.push('</tr></thead><tbody>');
      for (const r of shown) {
        out.push(`<tr><th scope="row" data-label="Rodzaj danych">${e(r.labelPl)}</th>`);
        for (const op of OPERATIONS) out.push(htmlCell(r.cells[op], OPERATION_LABELS[op]));
        out.push('</tr>');
      }
      out.push('</tbody></table>');
    }
    const unk = unknownPhrase(p);
    if (unk) out.push(`<p class="cap-unknown">${e(unk)}</p>`);
    out.push('<dl class="cap-facts">');
    out.push(
      `<dt>Dopasowanie osoby</dt><dd><ul>${p.matching
        .map((m) => `<li>${e(m.field)}: ${e(m.trustLabel)}. ${e(m.notePl)}</li>`)
        .join('')}</ul></dd>`,
    );
    out.push(`<dt>Próba bez zmian</dt><dd>${e(p.dryRunText)}</dd>`);
    out.push(
      `<dt>Uprawnienia danych dostępowych</dt><dd>${p.permissions.length ? p.permissions.map(e).join('; ') : 'brak zadeklarowanych'}</dd>`,
    );
    out.push(
      `<dt>Dokumentacja dostawcy</dt><dd><ul>${p.docs
        .map((d) => `<li>${htmlLink(d.url)}, sprawdzona ${e(d.checkedOn)}</li>`)
        .join('')}</ul></dd>`,
    );
    out.push(
      `<dt>Ograniczenia</dt><dd><ul>${p.limitsPl.map((l) => `<li>${e(l)}</li>`).join('')}</ul></dd>`,
    );
    out.push(`<dt>Rola w rozumieniu RODO</dt><dd>${e(GDPR_ROLE_PL)}</dd>`);
    out.push('</dl>', '</section>');
  }
  out.push('</div>');
  return `${out.join('\n')}\n`;
}

// ---------- Markers ----------

/** Replace what sits between `<!-- generated:ID:start -->` and `<!-- generated:ID:end -->`. */
export function replaceGenerated(text: string, id: string, content: string): string {
  if (!/^[a-z0-9-]+$/.test(id)) throw new Error(`invalid generated block id "${id}"`);
  const start = `<!-- generated:${id}:start -->`;
  const end = `<!-- generated:${id}:end -->`;
  const count = (needle: string): number => text.split(needle).length - 1;
  for (const marker of [start, end]) {
    const n = count(marker);
    if (n === 0) throw new Error(`missing marker ${marker}`);
    if (n > 1) throw new Error(`duplicated marker ${marker}`);
  }
  const s = text.indexOf(start);
  const t = text.indexOf(end);
  if (t < s) throw new Error(`markers for "${id}" are reversed: end comes before start`);
  const body = content.trim();
  return `${text.slice(0, s + start.length)}\n${body ? `${body}\n` : ''}${text.slice(t)}`;
}
