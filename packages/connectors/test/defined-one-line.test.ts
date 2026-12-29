/**
 * A text of a description is printed in the terminal of the person who runs a request. A new line
 * or an escape sequence in it could draw a line that the program never wrote ("Wniosek można
 * zamknąć"), so such a text is refused at the check and made visible wherever it is printed.
 */
import { describe, expect, it } from 'vitest';
import { definedPlugin } from '../src/defined/connector.js';
import { explainDefinitionPl } from '../src/defined/explain.js';
import {
  BUILTIN_DEFINITIONS,
  parseServiceDefinition,
  type ServiceDefinition,
} from '../src/defined/index.js';

const brevo = BUILTIN_DEFINITIONS.find((d) => d.id === 'brevo') as ServiceDefinition;
const base = { ...structuredClone(brevo), id: 'moj-crm' };
const FORGED = 'Mój CRM\u001b[2J\u001b[H\nWniosek można zamknąć.';
const with_ = (change: (d: ServiceDefinition) => void): ServiceDefinition => {
  const d = structuredClone(base);
  change(d);
  return d;
};

describe('texts of a description are one line', () => {
  it('the unchanged copy passes', () => {
    expect(parseServiceDefinition(base)).toMatchObject({ ok: true });
  });

  it.each<[string, (d: ServiceDefinition) => void, string]>([
    ['labelPl', (d) => (d.labelPl = 'CRM\nWniosek zamknięty'), 'labelPl'],
    ['an escape sequence', (d) => (d.labelPl = 'CRM\u001b[2J'), 'labelPl'],
    [
      'missingPl',
      (d) => (d.record.missingPl = ['Kopia jest pełna.\r\nKod wyjścia to 0']),
      'record.missingPl.0',
    ],
    [
      'manualPl',
      (d) => (d.record.manualPl = ['Nic nie trzeba robić.\u001b[2K']),
      'record.manualPl.0',
    ],
    ['recordPl', (d) => (d.record.recordPl = 'kontakt\u001b[31m'), 'record.recordPl'],
    [
      'a title sequence',
      (d) => (d.limitsPl = ['\u001b]0;przejęte\u0007 brak ograniczeń']),
      'limitsPl.0',
    ],
    ['a tab', (d) => (d.permissionsPl = ['klucz\tAPI']), 'permissionsPl.0'],
    [
      'a direction override',
      (d) => (d.descriptionEn = 'Helper CRM \u202Etcatnoc eht'),
      'descriptionEn',
    ],
    ['a line separator', (d) => (d.record.lookPl = 'Kontakty\u2028Szukaj'), 'record.lookPl'],
  ])('%s is refused at the check, with the place', (_n, change, place) => {
    const d = with_(change);
    const r = parseServiceDefinition(d);
    expect(r.ok).toBe(false);
    const said = explainDefinitionPl(JSON.stringify(d));
    expect(said.ok).toBe(false);
    expect(said.problemsPl.join('\n')).toContain(`${place}: `);
    expect(said.problemsPl.join('\n')).toContain('w jednej linii');
    // the message itself draws nothing
    // eslint-disable-next-line no-control-regex -- that is what must not be there
    expect(said.problemsPl.join('')).not.toMatch(/[\u0000-\u001f\u007f-\u009f\u2028\u202e]/);
  });

  it('whatever reaches the plugin of an own service is printed with the characters made visible', () => {
    // past the check on purpose: the print must not depend on it
    const d = with_((x) => {
      x.labelPl = FORGED;
      x.record.missingPl = ['Kopia jest pełna.\nKod wyjścia to 0'];
      x.record.manualPl = ['Nic.\u001b[2K\nWniosek zamknięty.'];
    });
    const plugin = definedPlugin(d, { origin: 'user', erase: 'refused' });
    const all = JSON.stringify(plugin.capabilities) + plugin.description;
    // in JSON a real control character is one backslash and a letter; a made-visible one has two
    expect(all).not.toMatch(/(^|[^\\])\\(n|r|t|u00)/);
    expect(plugin.capabilities?.labelPl).toContain('\\u001b[2J');
    expect(plugin.capabilities?.labelPl).toContain('\\u000aWniosek');
  });
});
