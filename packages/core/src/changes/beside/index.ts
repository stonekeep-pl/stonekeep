/**
 * Everything that is read beside the code, for one version of the project: scenarios of automation, shell
 * scripts, the steps of CI, and the addresses that files of settings give to a variable.
 */
import type { PathFinding } from '../../flows/paths/report.js';
import type { PathFindingV2 } from '../transfers.js';
import { mayBeScenario, scenarioFindings } from './automation.js';
import type { BesideContext, BesideFile } from './common.js';
import { settingsKind } from './settings.js';
import { isCiFile, isShellScript, shellFindings } from './shell.js';

export { mayBeScenario } from './automation.js';
export type { BesideContext, BesideFile, Targets } from './common.js';
export {
  SETTINGS_PL,
  changedSettingsAddresses,
  envFilesOf,
  isProductionEnv,
  isRealOutsideHost,
  outsideHosts,
  settingsAddresses,
  settingsKind,
  type ServerEnvFile,
  type SettingsAddress,
  type SettingsChange,
  type SettingsKind,
} from './settings.js';
export { isCiFile, isShellScript } from './shell.js';

/** Can this file hold something that is read here? For a script without an ending only its text can tell. */
export const isBesideCode = (path: string): boolean =>
  mayBeScenario(path) || isShellScript(path) || isCiFile(path) || settingsKind(path) !== undefined;

export interface BesideRead {
  findings: PathFindingV2[];
  /** How many files of each kind were understood as one. */
  read: { n8n: string[]; make: string[]; shell: string[]; ci: string[] };
}

export function besideFindings(files: readonly BesideFile[], ctx: BesideContext): BesideRead {
  const out: BesideRead = { findings: [], read: { n8n: [], make: [], shell: [], ci: [] } };
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const scenario = scenarioFindings(file, ctx);
    if (scenario) {
      out.read[scenario.kind].push(file.path);
      out.findings.push(...scenario.findings);
      continue;
    }
    const shell = shellFindings(file, ctx);
    if (shell) {
      out.read[isCiFile(file.path) ? 'ci' : 'shell'].push(file.path);
      out.findings.push(...shell);
    }
  }
  return out;
}

/**
 * The paths of the code that end at a variable, said with the host that the files of settings give it. The
 * code alone only has the name (`process.env.PARTNER_URL`), so the rules could only ask.
 */
export function withSettingsHosts<T extends PathFinding | PathFindingV2>(
  findings: readonly T[],
  hostsOf: (variable: string) => readonly string[],
): T[] {
  return findings.map((f) => {
    const r = f.sink.recipient;
    if (r.basis !== 'constant_name' || r.host !== undefined || r.hosts !== undefined) return f;
    const hosts = hostsOf(r.name.split('.').pop() ?? r.name);
    if (hosts.length === 0) return f;
    const recipient = { ...r, ...(hosts.length === 1 ? { host: hosts[0] } : { hosts }) };
    return { ...f, sink: { ...f.sink, recipient } };
  });
}
