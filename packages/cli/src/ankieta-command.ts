import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import {
  StonekeepError,
  makeTemporary,
  questionnaire as qn,
  removeTemporary,
  writeFileAtomic,
} from '@stonekeep/core';
import { SIGNATURE_FILES } from '@stonekeep/core/signing';
import type { Io } from './index.js';
import { checkSigningKey, signReport, verifySigned } from './signing-commands.js';

export interface QuestionnaireFlags {
  questionnaire?: string | undefined;
  status?: string | undefined;
  evidence?: string[] | undefined;
  note?: string | undefined;
  answer?: string | undefined;
  scope?: string | undefined;
  validUntil?: string | undefined;
  revision?: string | undefined;
  role?: string | undefined;
  client?: string | undefined;
  project?: string | undefined;
  format?: string | undefined;
  out?: string | undefined;
  date?: string | undefined;
  manifestSha256?: string | undefined;
  /** Private key file: the package is signed with it (Ed25519, local). */
  key?: string | undefined;
  passphraseEnv?: string | undefined;
  publicKey?: string | undefined;
  fingerprint?: string | undefined;
  zip: boolean;
  /** Take the sheet even when a decision was changed after the export. */
  overrideNewer?: boolean | undefined;
  strict: boolean;
  json: boolean;
  dryRun: boolean;
}

const USAGE = `użycie:
  stonekeep ankieta import <plik.csv|plik.xlsx> [--client <firma>] [--project <tytuł>] [--nadpisz-nowsze]   wczytaj ankietę klienta albo jej poprawioną wersję (starszy arkusz nie nadpisze nowszej decyzji)
  stonekeep ankieta status [--strict] [--json]                                          stan odpowiedzi, luki, dowody po terminie
  stonekeep ankieta zaproponuj                                                          dopisz ustalenia narzędzia i zaproponuj je do pytań
  stonekeep ankieta dowod <plik> --role <rola> --valid-until <data> --scope <zakres> [--revision <wersja>] [--note <co pokazuje>]
  stonekeep ankieta odpowiedz <nr pytania> --status <status> --role <rola> [--evidence E-001]... [--answer <tekst>] [--note <uwagi>]
  stonekeep ankieta eksport [--format csv|xlsx] [-o <plik>]                              ankieta do uzupełnienia w arkuszu
  stonekeep ankieta pakiet -o <folder|plik.zip> [--zip] [--key <klucz> [--passphrase-env ZMIENNA]]   pakiet dla klienta z manifestem SHA-256, opcjonalnie z podpisem
  stonekeep ankieta weryfikuj <folder|plik.zip> [--manifest-sha256 <suma>] [--public-key <plik.pub> | --fingerprint <odcisk>]   sprawdź pakiet (i podpis) lokalnie
Wspólne: --questionnaire <plik> (domyślnie stonekeep.ankieta.json), --date RRRR-MM-DD (data uruchomienia, np. do testów)
Statusy: ${qn.ANSWER_STATUSES.join(', ')}`;

const KEEP_SUM =
  'Zapisz tę sumę poza pakietem, np. w mailu do klienta. Bez niej nie wykryjesz podmiany pliku razem z manifestem.\n';

const fail = (message: string): never => {
  throw new StonekeepError('CONFIG', message);
};

function clock(flags: QuestionnaireFlags): string {
  if (flags.date === undefined) return new Date().toISOString();
  qn.checkDate(flags.date, '--date');
  return `${flags.date}T12:00:00.000Z`;
}

const MAX_INPUT = 10 * 1024 * 1024;

function readInput(io: Io, file: string): { bytes: Uint8Array; path: string } {
  const path = resolve(io.cwd, file);
  if (!existsSync(path) || !statSync(path).isFile()) fail(`Nie ma pliku: ${file}`);
  if (statSync(path).size > MAX_INPUT) fail('Plik jest za duży (limit 10 MB).');
  return { bytes: readFileSync(path), path };
}

interface Loaded {
  path: string;
  root: string;
  ctx: qn.TimeContext;
  q: qn.QuestionnaireFile;
}

/** Open the file and let the tool lower every status whose evidence no longer holds. */
function load(flags: QuestionnaireFlags, io: Io): Loaded {
  const path = resolve(io.cwd, flags.questionnaire ?? qn.QUESTIONNAIRE_FILENAME);
  const root = dirname(path);
  const ctx: qn.TimeContext = {
    now: clock(flags),
    lookup: (source) => qn.hashProjectFile(root, source),
  };
  const { questionnaire, changes } = qn.refreshQuestionnaire(qn.readQuestionnaireFile(path), ctx);
  if (changes.length > 0) {
    io.stdout('Po terminie albo po zmianie dowodu narzędzie obniżyło status:\n');
    for (const c of changes) io.stdout(`  ${c.id}: ${c.from} → ${c.to} (${c.reason})\n`);
    if (!flags.dryRun) qn.writeQuestionnaireFile(path, questionnaire);
  }
  return { path, root, ctx, q: questionnaire };
}

const shown = (io: Io, path: string): string => relative(io.cwd, path) || path;

/** The facts of the project, those of its code too, and the questions that ask for them. */
async function propose(flags: QuestionnaireFlags, io: Io): Promise<number> {
  const { path, root, ctx, q } = load(flags, io);
  const found = qn.collectSourceEvidence({ root, now: ctx.now, role: flags.role });
  const code = await (
    await import('./ankieta-code.js')
  ).codeEvidence({ root, now: ctx.now, role: flags.role });
  const drafts = [...found.drafts, ...code.drafts];
  let next = q;
  for (const draft of drafts) {
    const r = qn.addEvidence(next, draft, ctx);
    next = r.questionnaire;
    io.stdout(
      `  ${r.id}${r.reused ? ' (bez zmian)' : '  NOWY'}  ${draft.title}\n      ${draft.fact}\n      źródło: ${draft.source || 'ustalone w dniu kontroli'}; ważny do ${draft.validUntil}; rola: ${draft.role}\n` +
        (draft.limitation !== undefined ? `      ograniczenie: ${draft.limitation}\n` : ''),
    );
  }
  next = qn.proposeEvidence(next, ctx);
  if (!flags.dryRun) qn.writeQuestionnaireFile(path, next);
  for (const n of [...found.notes, ...code.notes]) io.stdout(`uwaga: ${n}\n`);
  const kinds = new Map(next.evidence.map((e) => [e.id, qn.factOf(e)]));
  const offered = next.questions.filter((x) => next.proposals[x.id] !== undefined);
  if (offered.length > 0) io.stdout('Pytania i ustalenia, które na nie odpowiadają:\n');
  for (const { id } of offered) {
    const ids = next.proposals[id] ?? [];
    const asked = new Set(qn.factsAsked(next.questions.find((x) => x.id === id)?.text ?? ''));
    const why = new Set(
      ids.flatMap((e) => {
        const kind = kinds.get(e);
        if (kind === undefined) return [];
        // offered in the place of the code that nobody read: the reason must not name another question
        return asked.has(kind)
          ? [qn.FACT_ABOUT[kind]]
          : [`${qn.FACT_ABOUT.odbiorcy}; kodu nie czytano, to tylko systemy z ustawień usuwania`];
      }),
    );
    io.stdout(`  ${id}: ${ids.join(', ')}  (pytanie dotyczy: ${[...why].join('; ')})\n`);
  }
  const silent = next.questions.length - offered.length;
  io.stdout(
    `Ustalenia: ${drafts.length}. Propozycje dla ${offered.length} z ${next.questions.length} pytań. To są propozycje: odpowiedź ustawia osoba.\n` +
      (silent > 0
        ? `Do ${silent} pytań program nie ma ustalenia. Przeczytaj je: może odpowiadać na nie dokument albo osoba z firmy.\n`
        : ''),
  );
  return 0;
}

/** `stonekeep ankieta ...` (alias `questionnaire`). Exit 1 when something was rejected or does not verify. */
export function runQuestionnaireCommand(
  args: readonly string[],
  flags: QuestionnaireFlags,
  io: Io,
): number | Promise<number> {
  const [sub, arg, ...extra] = args;
  if (sub === undefined || extra.length > 0) {
    if (extra.length > 0) io.stderr(`error: nadmiarowe argumenty: ${extra.join(' ')}\n`);
    io.stdout(`${USAGE}\n`);
    return sub === undefined && extra.length === 0 ? 2 : 2;
  }

  switch (sub) {
    case 'import': {
      if (arg === undefined) return fail(USAGE);
      const { bytes, path: inputPath } = readInput(io, arg);
      const read = qn.readTableFile(bytes, basename(inputPath));
      const target = resolve(io.cwd, flags.questionnaire ?? qn.QUESTIONNAIRE_FILENAME);
      for (const w of read.warnings) io.stdout(`uwaga: ${w}\n`);
      if (existsSync(target)) {
        const { path, ctx, q } = load(flags, io);
        const merged = qn.mergeTable(q, read.table, ctx, {
          role: flags.role,
          overrideNewer: flags.overrideNewer,
        });
        if (!flags.dryRun && (merged.changes.length > 0 || merged.questionnaire !== q))
          qn.writeQuestionnaireFile(path, merged.questionnaire);
        io.stdout(
          `Wczytano poprawki z ${basename(inputPath)}: zmian ${merged.changes.length}, odrzuconych wierszy ${merged.rejected.length}.\n`,
        );
        for (const c of merged.changes) io.stdout(`  zmiana  ${c}\n`);
        for (const w of merged.warnings) io.stdout(`  uwaga   ${w}\n`);
        for (const r of merged.rejected) io.stdout(`  ODRZUCONO  ${r}\n`);
        return merged.rejected.length > 0 ? 1 : 0;
      }
      const created = qn.createQuestionnaire(read.table, {
        title: flags.project ?? `Ankieta: ${basename(inputPath, extname(inputPath))}`,
        customer: flags.client ?? '',
        createdAt: qn.dayOf(clock(flags)),
        sourceFile: basename(inputPath),
        sourceFormat: read.format,
        sourceSha256: qn.sha256Of(bytes),
      });
      if (!flags.dryRun) qn.writeQuestionnaireFile(target, created.questionnaire);
      io.stdout(
        `Wczytano ${created.questionnaire.questions.length} pytań z ${basename(inputPath)} (${read.format}) do ${shown(io, target)}.\n`,
      );
      for (const w of created.warnings) io.stdout(`  uwaga   ${w}\n`);
      io.stdout('Dalej: `stonekeep ankieta zaproponuj`, potem `stonekeep ankieta odpowiedz`.\n');
      return 0;
    }

    case 'status': {
      const { q, ctx } = load(flags, io);
      const summary = qn.summarize(q, ctx);
      const assessments = qn.assessQuestionnaire(q, ctx);
      if (flags.json) {
        io.stdout(`${JSON.stringify({ ...summary, questions: assessments }, null, 2)}\n`);
      } else {
        io.stdout(`${q.title}: ${summary.total} pytań, luk: ${summary.gaps}.\n`);
        for (const [k, n] of Object.entries(summary.counts)) io.stdout(`  ${k}: ${n}\n`);
        for (const a of assessments.filter((x) => x.gap)) {
          const text = q.questions.find((x) => x.id === a.id)?.text ?? '';
          io.stdout(
            `  LUKA ${a.id}  ${a.effective ?? 'bez oceny'}  ${text.slice(0, 70)}${text.length > 70 ? '…' : ''}\n` +
              a.reasons.map((r) => `        ${r}\n`).join(''),
          );
        }
        const proposed = Object.keys(q.proposals).filter((id) => {
          const a = assessments.find((x) => x.id === id);
          return (
            a?.effective === null ||
            a?.effective === 'wymaga przeglądu' ||
            a?.effective === 'brak dowodu'
          );
        }).length;
        if (proposed > 0)
          io.stdout(
            `Narzędzie ma propozycje dowodów do ${proposed} pytań. Zdecyduje osoba: \`stonekeep ankieta odpowiedz\`.\n`,
          );
      }
      return flags.strict && summary.gaps > 0 ? 1 : 0;
    }

    case 'zaproponuj':
      if (arg !== undefined)
        return fail('Polecenie nie przyjmuje argumentów. Folder projektu to folder pliku ankiety.');
      return propose(flags, io);

    case 'dowod': {
      if (arg === undefined) return fail(USAGE);
      const { path, root, ctx, q } = load(flags, io);
      const source = qn.projectRelative(root, resolve(io.cwd, arg));
      const hash = qn.hashProjectFile(root, source);
      if (hash === null) return fail(`Nie ma pliku ${source} w folderze projektu.`);
      if (flags.validUntil === undefined)
        return fail('Podaj --valid-until RRRR-MM-DD: do kiedy dowód obowiązuje.');
      if (flags.scope === undefined || flags.scope.trim() === '')
        return fail('Podaj --scope: czego dotyczyło sprawdzenie.');
      const role = qn.checkRole(flags.role);
      const draft: qn.EvidenceDraft = {
        origin: 'człowiek',
        kind: 'plik',
        title: basename(source),
        fact: flags.note ?? `Dokument wskazany przez osobę w roli: ${role}.`,
        source,
        sha256: hash,
        version: flags.revision ?? '1',
        collectedAt: qn.dayOf(ctx.now),
        validUntil: qn.checkDate(flags.validUntil, '--valid-until'),
        role,
        scope: flags.scope.trim(),
        topics: qn.topicsOf(`${flags.scope} ${flags.note ?? ''} ${source}`),
      };
      const r = qn.addEvidence(q, draft, ctx);
      if (!flags.dryRun) qn.writeQuestionnaireFile(path, r.questionnaire);
      io.stdout(
        `${r.reused ? 'Dowód już zapisano' : 'Zapisano dowód'} ${r.id}: ${source} (SHA-256 ${hash.slice(0, 12)}…), ważny do ${draft.validUntil}. Dołącz go do odpowiedzi: --evidence ${r.id}\n`,
      );
      return 0;
    }

    case 'odpowiedz': {
      if (arg === undefined) return fail(USAGE);
      const { path, ctx, q } = load(flags, io);
      let status: qn.AnswerStatus | null | undefined;
      if (flags.status !== undefined) {
        const parsed = qn.parseStatus(flags.status);
        if (parsed === 'invalid' || parsed === null)
          return fail(`Nieznany status. Dozwolone: ${qn.ANSWER_STATUSES.join(', ')}.`);
        status = parsed;
      }
      const next = qn.recordAnswer(
        q,
        arg,
        {
          status,
          evidence: flags.evidence,
          role: flags.role,
          text: flags.answer,
          note: flags.note,
        },
        ctx,
      );
      if (!flags.dryRun) qn.writeQuestionnaireFile(path, next);
      const a = qn.answerOf(next, arg);
      io.stdout(
        `${arg}: ${a.status ?? 'bez oceny'}${a.evidence.length > 0 ? `, dowody: ${a.evidence.join(', ')}` : ''}, rola: ${a.role}, wpisów w historii: ${a.history.length}.\n`,
      );
      return 0;
    }

    case 'eksport': {
      if (arg !== undefined) return fail('Polecenie nie przyjmuje argumentów. Użyj -o <plik>.');
      const { ctx, q } = load(flags, io);
      const format =
        flags.format ?? (flags.out !== undefined && /\.xlsx$/i.test(flags.out) ? 'xlsx' : 'csv');
      if (format !== 'csv' && format !== 'xlsx')
        return fail(`Nieznany format „${format}”: csv albo xlsx.`);
      const bytes = qn.exportTableFile(q, format, ctx);
      if (flags.out === undefined) {
        if (format === 'xlsx')
          return fail('Plik XLSX trzeba zapisać do pliku: dodaj -o ankieta.xlsx.');
        io.stdout(new TextDecoder().decode(bytes));
        return 0;
      }
      const out = resolve(io.cwd, flags.out);
      if (format === 'csv') writeFileAtomic(out, new TextDecoder().decode(bytes));
      else writeFileSync(out, bytes);
      io.stdout(
        `Zapisano ${shown(io, out)}: ${q.questions.length} pytań. Uzupełnij kolumny „Status”, „Odpowiedź”, „Dowody (ID)”, „Rola”, „Uwagi” i wczytaj: stonekeep ankieta import ${shown(io, out)} --role <rola>\n`,
      );
      return 0;
    }

    case 'pakiet': {
      if (arg !== undefined) return fail('Polecenie nie przyjmuje argumentów. Użyj -o <folder>.');
      if (flags.out === undefined) return fail('Podaj -o <folder albo plik.zip>.');
      const { root, ctx, q } = load(flags, io);
      const built = qn.buildPackage(q, { ...ctx, root, forbidden: [io.cwd] });
      const out = resolve(io.cwd, flags.out);
      const zipOnly = /\.zip$/i.test(out);
      const signing = flags.key !== undefined;
      // a signed ZIP is made from a signed folder, so the folder is built in a temporary place
      const temp = zipOnly && signing ? makeTemporary('stonekeep-pakiet-') : undefined;
      const folder = temp !== undefined ? join(temp, 'pakiet') : out;
      try {
        if (signing) checkSigningKey(folder, flags, io);
        if (!zipOnly || signing) qn.writePackageFolder(folder, built);
        if (signing)
          signReport(
            folder,
            flags,
            {
              project: q.title,
              revisions: { base: null, head: null },
              scope: {
                notes: [
                  'Podpis obejmuje wszystkie pliki pakietu ankiety. Treść odpowiedzi to decyzje ludzi, podpis nie ocenia ich prawdziwości.',
                ],
              },
            },
            io,
          );
        if (zipOnly || flags.zip) {
          const zipPath = zipOnly ? out : `${out}.zip`;
          if (existsSync(zipPath)) return fail(`${shown(io, zipPath)} już istnieje.`);
          mkdirSync(dirname(zipPath), { recursive: true });
          const bytes = signing ? qn.zipFiles(qn.readPackageFolder(folder)) : qn.packageZip(built);
          writeFileSync(zipPath, bytes, { flag: 'wx' });
          io.stdout(`Zapisano ${shown(io, zipPath)}.\n`);
        }
      } finally {
        if (temp !== undefined) removeTemporary(temp);
      }
      io.stdout(
        `Pakiet: ${built.files.length + 1} plików${zipOnly ? '' : ` w ${shown(io, out)}`}; luk: ${built.gaps.length}.\n`,
      );
      for (const g of built.gaps)
        io.stdout(`  LUKA ${g.id}  ${g.status}  ${g.reasons.join('; ')}\n`);
      for (const n of built.notShipped) io.stdout(`  poza pakietem  ${n}\n`);
      io.stdout(`Suma manifestu SHA-256: ${built.manifestSha256}\n${KEEP_SUM}`);
      return 0;
    }

    case 'weryfikuj': {
      if (arg === undefined) return fail(USAGE);
      const target = resolve(io.cwd, arg);
      const r = qn.verifyPackage(target, {
        expectedManifestSha256: flags.manifestSha256,
        allowExtra: SIGNATURE_FILES,
      });
      const isZip = existsSync(target) && statSync(target).isFile();
      const signed = (
        isZip
          ? qn.readPackageZip(target).map((f) => f.path)
          : SIGNATURE_FILES.filter((f) => existsSync(join(target, f)))
      ).some((f) => SIGNATURE_FILES.includes(f));
      if (flags.json) io.stdout(`${JSON.stringify(r, null, 2)}\n`);
      else {
        io.stdout(
          r.ok
            ? `Pakiet zgodny z manifestem (${r.files} plików).\n`
            : 'Pakiet NIE przeszedł sprawdzenia:\n',
        );
        for (const p of r.problems) io.stdout(`  - ${p.path}: ${qn.PROBLEM_TEXT[p.code]}\n`);
        if (r.manifestSha256 !== null) io.stdout(`Suma manifestu SHA-256: ${r.manifestSha256}\n`);
        if (flags.manifestSha256 === undefined)
          io.stdout(
            'Sprawdzenie bez --manifest-sha256 wykrywa zmianę pliku, ale nie podmianę pliku razem z manifestem.\n',
          );
      }
      const trusted = flags.publicKey !== undefined || flags.fingerprint !== undefined;
      if (!signed) {
        if (trusted) {
          io.stdout('Pakiet nie jest podpisany, a podano klucz zaufany.\n');
          return 1;
        }
        return r.ok ? 0 : 1;
      }
      if (!trusted) {
        io.stdout(
          'Pakiet jest podpisany. Podaj --public-key <plik.pub> albo --fingerprint <odcisk>, żeby sprawdzić podpis.\n',
        );
        return r.ok ? 0 : 1;
      }
      let signature: number;
      if (isZip) {
        const temp = makeTemporary('stonekeep-weryfikacja-');
        try {
          for (const f of qn.readPackageZip(target)) {
            const path = join(temp, ...f.path.split('/'));
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, f.data);
          }
          signature = verifySigned(temp, flags, io);
        } finally {
          removeTemporary(temp);
        }
      } else signature = verifySigned(target, flags, io);
      return signature !== 0 ? signature : r.ok ? 0 : 1;
    }

    default:
      io.stderr(`error: nieznane polecenie „${sub}”\n`);
      io.stdout(`${USAGE}\n`);
      return 2;
  }
}
