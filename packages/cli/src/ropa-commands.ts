import { existsSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import {
  StonekeepError,
  ROPA_FILENAME,
  ROPA_LANGUAGES,
  buildRopa,
  loadConfig,
  readDataMap,
  readRopaFile,
  renderRopaMarkdown,
  ropaIssueText,
  ropaTemplate,
  ownFile,
  printable,
  writeFileAtomic,
  type RopaLanguage,
} from '@stonekeep/core';
import { speaking } from './hint.js';
import type { Io } from './index.js';
import { noteOpenQuestions } from './open-questions.js';

export interface RopaFlags {
  config?: string | undefined;
  datamap?: string | undefined;
  ropa?: string | undefined;
  lang?: string | undefined;
  format?: string | undefined;
  out?: string | undefined;
  date?: string | undefined;
  init: boolean;
  strict: boolean;
}

function parseLanguage(value: string | undefined): RopaLanguage | undefined {
  if (value === undefined) return undefined;
  if ((ROPA_LANGUAGES as readonly string[]).includes(value)) return value as RopaLanguage;
  throw new StonekeepError(
    'CONFIG',
    `unknown --lang "${value}" (expected ${ROPA_LANGUAGES.join(' or ')})`,
  );
}

/**
 * `stonekeep ropa [path]`: write the GDPR Art. 30 record from stonekeep.ropa.yaml and the
 * datamap. `--init` writes a starter stonekeep.ropa.yaml instead. Exit 1 with `--strict`
 * when the record has open points (for example PII tables no activity covers).
 */
export const runRopaCommand = (path: string, flags: RopaFlags, io: Io): number =>
  speaking(io, (spoken) => writeRopa(path, flags, io, spoken));

function writeRopa(path: string, flags: RopaFlags, plain: Io, io: Io): number {
  const root = resolve(io.cwd, path);
  const config = loadConfig(root, {
    configPath: flags.config !== undefined ? resolve(io.cwd, flags.config) : undefined,
    datamapPath: flags.datamap !== undefined ? resolve(io.cwd, flags.datamap) : undefined,
  });
  const ropaPath =
    flags.ropa !== undefined ? resolve(io.cwd, flags.ropa) : resolve(root, ROPA_FILENAME);
  const shown = (p: string) => relative(io.cwd, p) || p;
  const language = parseLanguage(flags.lang);
  const datamap = readDataMap(config.datamapPath);

  if (flags.init) {
    if (existsSync(ropaPath)) {
      throw new StonekeepError('CONFIG', `${shown(ropaPath)} already exists; edit it instead`);
    }
    writeFileAtomic(
      flags.ropa === undefined ? ownFile(root, ropaPath) : ropaPath,
      // like `init`: what was asked for, then the language of the project, then Polish
      ropaTemplate(datamap, language ?? (config.language === 'en' ? 'en' : 'pl')),
    );
    // the file speaks the language that was asked for; the sentence about it, that of the project
    io.stdout(
      (language ?? config.language ?? 'pl') === 'pl'
        ? `Zapisano ${shown(ropaPath)}. Podziel czynność TODO na prawdziwe czynności przetwarzania, potem uruchom \`stonekeep ropa\`.\n`
        : `Wrote ${shown(ropaPath)}. Split the TODO activity into real processing activities, then run \`stonekeep ropa\`.\n`,
    );
    return 0;
  }

  const format = flags.format ?? 'markdown';
  if (format !== 'markdown' && format !== 'json') {
    throw new StonekeepError('CONFIG', `unknown --format "${format}" (expected markdown or json)`);
  }
  if (flags.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(flags.date)) {
    throw new StonekeepError('CONFIG', `--date must be YYYY-MM-DD, got "${flags.date}"`);
  }

  const ropa = buildRopa(readRopaFile(ropaPath), datamap, {
    ...(flags.date !== undefined ? { asOf: flags.date } : {}),
    ...(language !== undefined ? { language } : {}),
  });
  const spoken = language ?? ropa.language;
  const output =
    format === 'json' ? `${JSON.stringify(ropa, null, 2)}\n` : renderRopaMarkdown(ropa);

  if (flags.out !== undefined) {
    const outPath = resolve(io.cwd, flags.out);
    writeFileAtomic(outPath, output);
    io.stdout(
      spoken === 'pl'
        ? `Zapisano ${shown(outPath)}. Czynności przetwarzania: ${ropa.activities.length}, kwestie do wyjaśnienia: ${ropa.issues.length}.\n`
        : `Wrote ${shown(outPath)}: ${ropa.activities.length} processing activit${ropa.activities.length === 1 ? 'y' : 'ies'}, ${ropa.issues.length} open point${ropa.issues.length === 1 ? '' : 's'}\n`,
    );
  } else {
    plain.stdout(output);
  }
  noteOpenQuestions(config, io, spoken);
  // In Polish the words of the document, so that the list on the screen and the one in the file agree.
  for (const issue of ropa.issues)
    io.stderr(
      spoken === 'pl'
        ? `uwaga: ${ropaIssueText(issue, 'pl')}\n`
        : `warning: ${printable(issue.message)}\n`,
    );
  // Advice is no open point: it is said, and `--strict` does not count it.
  for (const advice of ropa.advice)
    io.stderr(
      spoken === 'pl'
        ? `wskazówka: ${ropaIssueText(advice, 'pl')}\n`
        : `advice: ${printable(advice.message)}\n`,
    );
  return flags.strict && ropa.issues.length > 0 ? 1 : 0;
}
