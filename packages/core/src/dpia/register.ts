/**
 * The one thing `stonekeep dpia` writes into the record of processing: the role that decides for the
 * controller. A person says it once; comments and the order of the file stay as they are.
 */
import { parseDocument } from 'yaml';
import { StonekeepError } from '../errors.js';
import { parseRopa } from '../ropa.js';
import { isOfficerRole } from '../stamps.js';
import { parseYamlText } from '../yaml-text.js';
import { checkProse } from './assess.js';

export function withDecisionRole(text: string, role: string, source: string): string {
  const name = checkProse(role, 'rola, która decyduje w imieniu administratora', 80).replace(
    /\s+/g,
    ' ',
  );
  if (isOfficerRole(name))
    throw new StonekeepError(
      'CONFIG',
      `„${name}” to inspektor ochrony danych. Inspektor doradza (art. 39 ust. 1 lit. c RODO); decyzje podejmuje administrator (art. 35 ust. 1 i 2). Podaj rolę osoby, która decyduje w imieniu administratora, np. właściciel albo zarząd.`,
    );
  const doc = parseDocument(text);
  doc.setIn(['controller', 'decisionRole'], name);
  const out = doc.toString({ lineWidth: 0 });
  // nothing is written that the program could not read again
  parseRopa(parseYamlText(out), source);
  return out;
}
