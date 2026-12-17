import {
  StonekeepError,
  analyseFlows,
  flowsToSarif,
  loadConfig,
  readDataMap,
  renderFlowsMarkdown,
} from '@stonekeep/core';
import type { Io } from './index.js';

/**
 * `stonekeep flows [path]`: where mapped personal-data fields go inside one function, to a log or to
 * the configured HTTP client. Optional and local. Findings are questions for a review, so they never
 * change the exit code; 2 means that the result is not complete: some files could not be analysed, or
 * `flows.modelModules` does not fit the imports.
 */
export async function runFlowsCommand(
  path: string,
  flags: { config?: string | undefined; datamap?: string | undefined; format?: string | undefined },
  io: Io,
): Promise<number> {
  const format = flags.format ?? 'text';
  if (!['text', 'json', 'sarif'].includes(format)) {
    throw new StonekeepError('CONFIG', 'unknown --format (expected text, json or sarif)');
  }
  const config = loadConfig(path, { configPath: flags.config, datamapPath: flags.datamap });
  if (config.flows === undefined) {
    throw new StonekeepError(
      'CONFIG',
      'stonekeep flows needs the section "flows" in stonekeep.config.json: which logger and which HTTP client to follow',
    );
  }
  const analysis = await analyseFlows({
    root: config.root,
    config: config.flows,
    map: readDataMap(config.datamapPath),
    exclude: config.exclude,
  });
  if (format === 'json') io.stdout(`${JSON.stringify(analysis, null, 2)}\n`);
  else if (format === 'sarif') io.stdout(`${JSON.stringify(flowsToSarif(analysis), null, 2)}\n`);
  else io.stdout(renderFlowsMarkdown(analysis));
  const unread = analysis.incomplete.length;
  const misfits = analysis.warnings?.length ?? 0;
  if (unread > 0) io.stderr(`warning: ${unread} file(s) not analysed; their flows are unknown\n`);
  if (misfits > 0)
    io.stderr(
      `warning: ${misfits} problem(s) with "flows.modelModules"; flows of these types may be missing\n`,
    );
  return unread + misfits === 0 ? 0 : 2;
}
