// The server-log sentence of the privacy policy and the release check that stands behind it:
// no number is ever invented, and a release is refused while the number or the address is missing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, logState, render, validate } from '../render.mjs';

const site = join(dirname(fileURLToPath(import.meta.url)), '..');
const template = readFileSync(join(site, 'polityka-prywatnosci.html'), 'utf8');
const base = loadConfig(site);
const withLogs = (hostingLogDays, address = 'ul. Przykładowa 1, 00-001 Warszawa') => ({
  ...base,
  company: { ...base.company, address },
  privacy: { ...base.privacy, hostingLogDays },
});
const page = (cfg) => render(template, cfg).replace(/\s+/g, ' ');

describe('the sentence about IP addresses in server logs', () => {
  it('says the number of days when it is known', () => {
    const html = page(withLogs(14));
    assert.match(html, /przechowuje go w logach przez 14 dni/);
    assert.match(html, /art\. 6 ust\. 1 lit\. f RODO/);
    assert.doesNotMatch(html, /Nie włączyliśmy logów/);
    assert.doesNotMatch(html, /podamy tu przed publikacją/);
  });

  it('says that no logs are kept when the number is 0', () => {
    const html = page(withLogs(0));
    assert.match(html, /Nie włączyliśmy logów odwiedzin/);
    assert.doesNotMatch(html, /dni, aby zapewnić/);
    // the legal basis stands next to it, and no promise that the hosting provider keeps nothing
    assert.match(html, /art\. 6 ust\. 1 lit\. f RODO/);
    assert.match(html, /art\. 21 RODO/);
    assert.match(html, /sami nie przechowujemy Twojego adresu IP/);
    assert.match(html, /Dostawca hostingu może zapisywać go we własnych dziennikach bezpieczeństwa/);
    assert.doesNotMatch(html, /nie zostaje zapisany/);
  });

  it('while the number is not looked up (null) it is a plain sentence, not an invented period', () => {
    const html = page(withLogs(null));
    assert.match(html, /Okres przechowywania podamy tu przed publikacją strony/);
    assert.doesNotMatch(html, /przez \d+ dni/);
    assert.doesNotMatch(html, /czas wynikający z jego ustawień/);
  });

  it('the shipped config holds no invented number', () => {
    assert.equal(base.privacy.hostingLogDays, null);
    assert.equal(logState(base), 'unknown');
  });

  it('an extension of the deadline comes with the reason, in the first month', () => {
    assert.match(page(withLogs(0)), /w pierwszym miesiącu powiemy Ci o tym i o przyczynie/);
  });
});

describe('the release check', () => {
  const errors = (cfg) => validate(cfg).errors.join(' | ');

  it('refuses unknown log days and an empty address', () => {
    const e = errors(withLogs(null, ''));
    assert.match(e, /hostingLogDays is null/);
    assert.match(e, /company\.address is empty/);
  });

  it('refuses each of them alone', () => {
    assert.match(errors(withLogs(null)), /hostingLogDays/);
    assert.doesNotMatch(errors(withLogs(null)), /company\.address/);
    assert.match(errors(withLogs(30, '')), /company\.address/);
    assert.doesNotMatch(errors(withLogs(30, '')), /hostingLogDays/);
  });

  it('lets a release through when both are filled in (0 is an answer)', () => {
    for (const days of [0, 1, 90]) {
      const e = validate(withLogs(days)).errors.filter((x) => /address|hostingLogDays/.test(x));
      assert.deepEqual(e, []);
    }
  });

  it('does not accept a made-up kind of value', () => {
    for (const bad of [-1, 1.5, '30', undefined, NaN]) assert.equal(logState(withLogs(bad)), 'unknown');
  });
});
