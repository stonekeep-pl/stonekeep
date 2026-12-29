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
  // the recorded decision to go without an address has its own tests below
  company: { ...base.company, address, addressDecision: undefined },
  privacy: { ...base.privacy, hostingLogDays },
});
const page = (cfg) => render(template, cfg).replace(/\s+/g, ' ');

describe('the sentence about IP addresses in server logs', () => {
  it('says the number of days when it is known', () => {
    const html = page(withLogs(14));
    assert.match(html, /przechowuje go w logach przez 14 dni/);
    assert.match(html, /art\. 6 ust\. 1 lit\. f RODO/);
    assert.doesNotMatch(html, /Logi odwiedzin są wyłączone/);
    assert.doesNotMatch(html, /podam tu przed publikacją/);
  });

  it('says that no logs are kept when the number is 0', () => {
    const html = page(withLogs(0));
    assert.match(html, /Logi odwiedzin są wyłączone/);
    assert.doesNotMatch(html, /dni, aby zapewnić/);
    // the legal basis stands next to it, and no promise that the hosting provider keeps nothing
    assert.match(html, /art\. 6 ust\. 1 lit\. f RODO/);
    assert.match(html, /art\. 21 RODO/);
    assert.match(html, /sam nie przechowuję Państwa adresu IP/);
    assert.match(html, /Dostawca hostingu może zapisywać go we własnych dziennikach bezpieczeństwa/);
    assert.doesNotMatch(html, /nie zostaje zapisany/);
  });

  it('while the number is not looked up (null) it is a plain sentence, not an invented period', () => {
    const html = page(withLogs(null));
    assert.match(html, /Okres przechowywania podam tu przed publikacją strony/);
    assert.doesNotMatch(html, /przez \d+ dni/);
    assert.doesNotMatch(html, /czas wynikający z jego ustawień/);
  });

  it('the shipped config says 0 only with the day it was read, not an invented number', () => {
    assert.equal(base.privacy.hostingLogDays, 0);
    assert.equal(logState(base), 'none');
    const line = readFileSync(join(site, 'config.js'), 'utf8').split('\n').find((l) => /^\s*hostingLogDays:/.test(l));
    assert.match(line, /CloudFront .* all off \(read \d{4}-\d{2}-\d{2}\)/);
  });

  it('an extension of the deadline comes with the reason, in the first month', () => {
    assert.match(page(withLogs(0)), /w pierwszym miesiącu powiem Państwu o tym i o przyczynie/);
  });
});

describe('the form „Porozmawiajmy” (28.12.2026: no consent box, the visitor asks for the talk himself)', () => {
  const dom = readFileSync(join(site, 'index.html'), 'utf8');
  const html = page(withLogs(0));
  const forma = render(dom, withLogs(0)).replace(/\s+/g, ' ').replace(/&nbsp;|\u00a0/g, ' ');

  it('page and policy name the same basis, the same period and the right to object', () => {
    for (const s of [forma, html]) {
      assert.match(s, /[Nn]ajpóźniej 12 miesięcy po ostatniej wiadomości/);
      assert.match(s, /sprzeciw/);
      assert.doesNotMatch(s, /po zakończeniu kontaktu/);
    }
    assert.match(forma, /art\. 6 ust\. 1 lit\. b albo f RODO/);
    assert.match(html, /„Porozmawiajmy”[\s\S]*?art\. 6 ust\. 1 lit\. b RODO, gdy piszą Państwo we własnym imieniu, albo lit\. f, gdy w imieniu firmy/);
    assert.match(html, /Prawo sprzeciwu\./);
    assert.doesNotMatch(dom, /f-consent|Zgadzam się/);
  });

  it('the policy describes every field that the page sends, and none that it does not have', () => {
    const pola = [...dom.slice(dom.indexOf('<form id="demoForm"'), dom.indexOf('</form>')).matchAll(/ name="(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(pola, ['message', 'name', 'email', 'website', 'company']);
    const punkt = html.slice(html.indexOf('2. Jakie dane'), html.indexOf('„Państwa opinia”'));
    for (const s of ['imię i nazwisko', 'adres e-mail', 'nazwę firmy lub projektu', 'treść wiadomości', 'adres strony, z której wysłano formularz']) assert.ok(punkt.includes(s), s);
    assert.doesNotMatch(punkt, /wielkość zespołu|obszary/);
  });

  it('consent stays only with the form „Państwa opinia”, and the page speaks with one voice', () => {
    assert.match(html, /opinii[\s\S]*?podstawą jest Państwa zgoda \(art\. 6 ust\. 1 lit\. a RODO\)/);
    assert.match(html, /cofnięcie zgody[\s\S]*?dotyczy to formularza „Państwa opinia”/);
    const tekst = html.replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').replaceAll('„Państwa opinia”', '');
    assert.doesNotMatch(tekst, /(?<![\p{L}])(?:Tw[oó]j\p{L}*|Ci|Cię|nasz\p{L}*|demo)(?![\p{L}])/iu);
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

  describe('without a postal address', () => {
    const decyzja = { bezAdresu: true, zdecydowano: '2026-12-28', do: '2027-02-28' };
    const bez = (d) => ({ ...withLogs(0, ''), company: { ...withLogs(0, '').company, addressDecision: d } });
    const adres = (cfg, dzis) => {
      const { errors: e, warnings: w } = validate(cfg, dzis);
      return [e.filter((x) => /address/i.test(x)).length, w.filter((x) => /NO POSTAL ADDRESS/.test(x)).length];
    };
    it('a recorded decision lets the build through with a loud warning, its last day included', () => {
      assert.deepEqual(adres(bez(decyzja), '2026-12-28'), [0, 1]);
      assert.deepEqual(adres(bez(decyzja), '2027-02-28'), [0, 1]);
    });
    it('after the last day the build stops again and says why', () => {
      assert.deepEqual(adres(bez(decyzja), '2027-03-01'), [1, 0]);
      assert.match(validate(bez(decyzja), '2027-03-01').errors.join(), /ended on 2027-02-28/);
    });
    it('without the record, or with half of it, silence is not a decision', () => {
      for (const d of [undefined, {}, { ...decyzja, bezAdresu: 'tak' }, { bezAdresu: true, zdecydowano: '2026-12-28' }, { ...decyzja, do: '2027-13-45' }, { ...decyzja, do: 'zawsze' }])
        assert.deepEqual(adres(bez(d), '2026-12-28'), [1, 0], JSON.stringify(d));
    });
    it('an address that is filled in needs no decision', () => {
      assert.deepEqual(adres(withLogs(0), '2030-01-01'), [0, 0]);
    });
    it('the pages say nothing about the decision', () => {
      assert.doesNotMatch(page(bez(decyzja)), /addressDecision|bezAdresu|2027-02-28/);
    });
  });

  it('does not accept a made-up kind of value', () => {
    for (const bad of [-1, 1.5, '30', undefined, NaN]) assert.equal(logState(withLogs(bad)), 'unknown');
  });
});
