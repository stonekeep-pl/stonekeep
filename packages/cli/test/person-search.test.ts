/** Values that the program makes never look like a person, and a person beside them is always found. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { looksPersonal } from '@stonekeep/core';
import { describe, expect, it } from 'vitest';
import { commitLabel } from '../../connectors/src/report/context.js';
import { findPerson, FORMS, MADE, sharesWord, wordsOf } from '../src/person-search.js';

/** The same hex digits on every computer and every day: the test must not depend on luck. */
const hex = (seed: string): string => createHash('sha256').update(seed).digest('hex');
const commitOf = (i: number): string => hex(`commit ${i}`).slice(0, 40);
const uuidOf = (i: number): string =>
  hex(`run ${i}`).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5');
const planOf = (i: number): string =>
  `plan1-${(29_900_000 + i).toString(36)}-${hex(`a ${i}`).slice(0, 32)}-${hex(`b ${i}`).slice(0, 24)}`;
/** A transaction number has up to 19 digits on an old server, and a run may have no services. */
const resumeOf = (i: number): string =>
  [
    uuidOf(i),
    String(BigInt(`0x${hex(`t ${i}`).slice(0, 15)}`)).slice(0, 1 + (i % 19)),
    String(1_700_000_000_000 + i * 9_999_991),
    ...(i % 5 === 0 ? [] : ['fakturownia,getresponse,payu']),
    hex(`m ${i}`).slice(0, 32),
  ].join('.');

const APPENDIX = 'raport-sprawy/zalacznik-techniczny.json';
const HINT = (code: string): string =>
  `Bez kodu tego przebiegu następny nikogo nie znajdzie. Uruchom razem z --finish-earlier-erasure ${code}`;
const MANY = 20_000;

describe('what the program writes is never refused', () => {
  it(`${MANY} commits, sums, runs, marks, seals, plan codes and resume codes`, () => {
    let risky = 0;
    const refused: string[] = [];
    for (let i = 0; i < MANY; i++) {
      const commit = commitOf(i);
      const label = commitLabel({ commit, dirty: true }) ?? '';
      if (looksPersonal(label)) risky++;
      const appendix = {
        runId: uuidOf(i),
        commit: i % 2 === 0 ? commit : label,
        dataMap: { sha256: hex(`map ${i}`) },
        policy: { sha256: hex(`policy ${i}`) },
      };
      const run = {
        id: uuidOf(i),
        startedAt: new Date(1_700_000_000_000 + i * 9_999_991).toISOString(),
        plan: { code: planOf(i), accounts: [{ mark: hex(`k ${i}`).slice(0, 16) }] },
        hints: [HINT(resumeOf(i))],
        seal: hex(`seal ${i}`).slice(0, 32),
      };
      if (findPerson(APPENDIX, appendix, ['1']) ?? findPerson('raport.json', run, ['1']))
        refused.push(`${appendix.commit} ${run.plan.code} ${run.hints[0]}`);
    }
    expect(refused).toEqual([]);
    // Without the list of fields some of these would have been refused: the sample is a real test.
    expect(risky).toBeGreaterThan(100);
  }, 60_000);

  it('values made only of digits, the worst case of each form', () => {
    const d = '8501011234500000019152500011220000001918501011234500000019152500';
    const [commit, sha256, mark] = [d.slice(0, 40), d, d.slice(0, 16)];
    expect(findPerson(APPENDIX, { commit, dataMap: { sha256 } }, [])).toBeUndefined();
    expect(findPerson('raport.json', { plan: { accounts: [{ mark }] } }, [])).toBeUndefined();
    expect(findPerson('raport-wydania.json', { fromKey: mark }, [])).toBeUndefined();
  });

  it.each(['sprawa', 'sprawa-starsza-wersja', 'wydanie', 'ankieta', 'sprawa-po-awarii'])(
    'every id in a real file is in the list, so no new one can wait for an unlucky day: %s',
    (name) => {
      const file = fileURLToPath(new URL(`./most/${name}.json`, import.meta.url));
      const { files } = JSON.parse(readFileSync(file, 'utf8')) as {
        files: { path: string; text: string }[];
      };
      const unknown: string[] = [];
      const walk = (v: unknown, at: string): void => {
        if (typeof v === 'string') {
          if (/^[0-9a-f]{12,}\b|^[0-9a-f]{8}-[0-9a-f]{4}-|^plan\d/.test(v) && !(at in MADE))
            unknown.push(at);
        } else if (typeof v === 'object' && v !== null)
          for (const [k, x] of Object.entries(v))
            walk(x, Array.isArray(v) ? `${at}[]` : `${at}.${k}`);
      };
      for (const f of files.filter((x) => !x.path.startsWith('podpis-'))) {
        walk(JSON.parse(f.text), f.path);
        expect(
          findPerson(f.path, JSON.parse(f.text), ['1', 'Teodozja Krzemieniecka']),
        ).toBeUndefined();
      }
      expect(unknown).toEqual([]);
    },
  );
});

describe('what the program counts and measures', () => {
  it.each(['sprawa', 'sprawa-starsza-wersja', 'wydanie', 'ankieta', 'sprawa-po-awarii'])(
    'no number in a real file is mistaken for the customer with that number: %s',
    (name) => {
      const file = fileURLToPath(new URL(`./most/${name}.json`, import.meta.url));
      const { files } = JSON.parse(readFileSync(file, 'utf8')) as {
        files: { path: string; text: string }[];
      };
      let numbers = 0;
      const all: string[] = [];
      const walk = (v: unknown): void => {
        if (typeof v === 'number') {
          numbers++;
          if (v > 99) all.push(String(v));
        } else if (typeof v === 'object' && v !== null) Object.values(v).forEach(walk);
      };
      const own = files.filter((f) => !f.path.startsWith('podpis-'));
      for (const f of own) walk(JSON.parse(f.text));
      expect(numbers).toBeGreaterThan(5);
      // Everybody at once: a customer for each number that stands in the file.
      for (const f of own) expect(findPerson(f.path, JSON.parse(f.text), all)).toBeUndefined();
    },
  );

  it('the same number in a field that nobody named is found', () => {
    expect(findPerson('raport.json', { durationMs: 833 }, ['833'])).toBeUndefined();
    expect(findPerson('raport.json', { customer: 833 }, ['833'])?.why).toBe('person');
  });
});

describe('a person beside such a value is found', () => {
  const PEOPLE = [
    ['phone', '+48 000 000 191'],
    ['phone without spaces', '000000191'],
    ['PESEL', '85010112345'],
    ['NIP', '525-000-11-22'],
    ['e-mail', 'jan.obcy@example.test'],
  ] as const;
  const values = [commitOf(1), uuidOf(1), planOf(1), hex('x'), resumeOf(1)];

  it.each(PEOPLE)('%s before, after and between, in a text that a person typed', (_, secret) => {
    for (const v of values)
      for (const text of [`${secret} ${v}`, `${v} ${secret}`, `${v}, tel. ${secret}, ${v}`])
        for (const [file, value, at] of [
          ['ocena.json', { manualSteps: [{ confirmation: { confirmedBy: text } }] }, 'confirmedBy'],
          ['raport.json', { hints: [text] }, 'hints'],
        ] as const)
          expect(findPerson(file, value, [])?.at, text).toContain(at);
  });

  it('a digit glued to the code of a run is not part of the code', () => {
    expect(findPerson('raport.json', { hints: [`${resumeOf(1)}000000191`] }, [])).toBeDefined();
    const inName = resumeOf(1).replace('fakturownia', '000000191');
    expect(findPerson('raport.json', { hints: [inName] }, [])).toBeDefined();
    const named = resumeOf(1).replace('fakturownia', 'sklep-000000191');
    expect(findPerson('raport.json', { hints: [named] }, [])).toBeDefined();
  });

  it.each(PEOPLE)('%s in a field of the program is refused: it has not its form', (_, secret) => {
    const commit = commitOf(1);
    for (const text of [secret, `${commit} ${secret}`, `${secret} ${commit}`, `${commit}${secret}`])
      expect(findPerson(APPENDIX, { commit: text }, []), text).toEqual({
        at: `${APPENDIX}.commit`,
        why: 'form',
      });
    expect(findPerson('raport.json', { id: secret }, [])?.why).toBe('form');
  });

  it('the known values of the person are looked for in the fields of the program too', () => {
    expect(findPerson('raport.json', { id: '4471' }, ['4471'])?.why).toBe('person');
    const label = `${commitOf(1)} (są niezatwierdzone zmiany)`;
    expect(findPerson(APPENDIX, { commit: label }, ['zmiany'])?.why).toBe('person');
    expect(findPerson(APPENDIX, { commit: label }, ['4471'])).toBeUndefined();
  });

  it('a hash that a person typed is searched as before, and so is a bare number', () => {
    const digits = commitOf(1).replace(/[a-f]/g, '7');
    expect(findPerson('ocena.json', { note: digits }, [])?.why).toBe('unknown');
    expect(findPerson('ocena.json', { reference: 85010112345 }, [])?.why).toBe('unknown');
    expect(findPerson('ocena.json', { version: 1 }, ['1'])).toBeUndefined();
  });
});

describe('a known value in other spellings', () => {
  const KNOWN = ['teodozja.krzemieniecka@example.test', 'Teodozja Krzemieniecka', '4471'];
  const base64 = (t: string): string => Buffer.from(t).toString('base64');
  const note = (text: unknown) => findPerson('ocena.json', { note: text }, KNOWN);

  it.each([
    ['percent-encoded', 'konto teodozja.krzemieniecka%40example.test'],
    [
      'inside an address',
      'https://sklep.example/konto?e=teodozja.krzemieniecka%40example.test&x=1',
    ],
    ['encoded twice', 'teodozja.krzemieniecka%2540example.test'],
    ['base64', base64('teodozja.krzemieniecka@example.test')],
    ['base64 of more than the value', `token ${base64('imie=Teodozja Krzemieniecka;x')}`],
    ['base64 for addresses', Buffer.from('??Teodozja Krzemieniecka').toString('base64url')],
    ['the surname alone', 'sprawa pani Krzemienieckiej? nie: KRZEMIENIECKA'],
    ['the first name alone', 'dzwoniła Teodozja'],
    ['turned round', 'Krzemieniecka Teodozja'],
    ['two spaces and a line', 'Teodozja  \n Krzemieniecka'],
    ['with an initial', 'T. Krzemieniecka'],
    ['in an address without spaces', 'https://sklep.example/Teodozja+Krzemieniecka'],
    ['a number of three digits or more', 4471],
    ['the same as text', '4471'],
  ])('%s', (_, text) => {
    expect(note(text)?.why).toBe('person');
  });

  it.each([
    ['turned round', 'Nox Jan'],
    ['turned round with a comma', 'Nox, Jan'],
    ['an initial first', 'sprawa p. J. Nox'],
    ['an initial without a space', 'J.Nox'],
    ['an initial last', 'Nox J.'],
    ['an initial last, without a dot', 'Nox J'],
    ['the other word as the initial', 'Jan N.'],
  ])('a short name, %s', (_, text) => {
    expect(findPerson('ocena.json', { note: text }, ['Jan Nox'])?.why).toBe('person');
  });

  it.each(['J. Noxowski', 'Janek Nox2', 'T.K.', 'Nox', 'Jan', 'equinox jan'])(
    'a short name is not "%s"',
    (text) => {
      expect(findPerson('ocena.json', { note: text }, ['Jan Nox'])).toBeUndefined();
    },
  );

  it('a long line in the list of her data does not make thousands of patterns', () => {
    const line = Array.from(
      { length: 400 },
      (_, i) => `ab${String.fromCharCode(97 + (i % 26))}`,
    ).join(' ');
    const texts = Array.from({ length: 2000 }, (_, i) => `zwykły tekst numer ${i}`);
    const start = performance.now();
    expect(findPerson('ocena.json', { texts }, [line])).toBeUndefined();
    expect(performance.now() - start).toBeLessThan(5000);
  }, 30_000);

  it('a word of the name of the client does not count alone, the whole name does', () => {
    const names = wordsOf('sklep-maja', 'Sklep Maja', 'Sklep Wisła');
    const find = (person: string, text: string) =>
      findPerson('raport.json', { note: text }, [person], names)?.why;
    expect(find('Maja Nowak', 'Sklep Maja, sklep-maja')).toBeUndefined();
    expect(find('Katarzyna Wisła', 'Sklep Wisła')).toBeUndefined();
    for (const text of ['Maja Nowak', 'Nowak', 'M. Nowak', 'Nowak Maja', 'Maja N.'])
      expect(find('Maja Nowak', text), text).toBe('person');
    expect(find('Katarzyna Wisła', 'Katarzyna')).toBe('person');
  });

  it('a name without Polish marks is the same name, both ways', () => {
    const find = (name: string, text: string) => findPerson('ocena.json', { note: text }, [name]);
    expect(find('Bogumił Faliński', 'p. Falinski')?.why).toBe('person');
    expect(find('Boleslaw Zolw', 'Bolesław')?.why).toBe('person');
  });

  it.each([
    ['part of a longer word', 'Teodozjanka i Krzemieniczanin'],
    ['a longer number', '44710 i 14471'],
    ['a short word of a name', 'ul. Jan'],
    ['the domain of her e-mail', 'example test'],
    ['a count', 447],
  ])('%s is somebody or something else', (_, text) => {
    expect(findPerson('ocena.json', { note: text }, [...KNOWN, 'Jan Teodozy'])).toBeUndefined();
  });

  it('thousands of sums never decode to her: knowing her changes nothing', () => {
    for (let i = 0; i < 5000; i++) {
      const text = `${hex(`z ${i}`)} ${Buffer.from(hex(`y ${i}`), 'hex').toString('base64')}`;
      expect(note(text)).toEqual(findPerson('ocena.json', { note: text }, []));
    }
  });

  it('an unknown e-mail, percent-encoded, is of nobody knows whom', () => {
    expect(note('jan.obcy%40example.test')?.why).toBe('unknown');
  });

  describe('as Polish sentences and careless or sly typing write it', () => {
    const KNOWN = ['Teodozja Krzemieniecka', '+48 600 100 200', '833'];
    const why = (note: unknown, known = KNOWN, names?: ReadonlySet<string>) =>
      findPerson('raport.json', { note }, known, names)?.why;

    it.each([
      ['Krzemieniecka', 'dane pani Krzemienieckiej usunięto'],
      ['Krzemieniecka', 'rozmowa z panią Krzemieniecką'],
      ['Krzemieniecka', 'państwo Krzemienieccy', false],
      ['Teodozja Krzemieniecka', 'sprawa T. Krzemienieckiej'],
      ['Teodozja Krzemieniecka', 'prosiła Teodozję o numer'],
      ['Jan Nowak', 'umowa z Janem Nowakiem'],
      ['Jan Nowak', 'wniosek Nowaka, Jana'],
      ['Adam Kowalski', 'pismo do pana Kowalskiego'],
      ['Anna Zielińska', 'zgoda Anny Zielińskiej'],
      ['Anna Zielińska', 'rozmawiano z Anną'],
      ['Marek Wróbel', 'telefon do Marka Wróbla'],
      ['Monika Kozieł', 'przekazano Monice'],
      ['Marta Lis', 'o pani Marcie'],
      ['Olga Pietrucha', 'Oldze Pietrusze odpisano'],
      ['Jerzy Cichy', 'dane Jerzego Cichego'],
    ])('%s in "%s"', (name, text, found: boolean = true) => {
      expect(why(text, [name])).toBe(found ? 'person' : undefined);
    });

    it('other words and other people are left alone', () => {
      for (const text of [
        'krzemień i krzemionka',
        'Krzemieński',
        'Nowakowska prowadzi sprawę',
        'marka produktu: Fala',
        'nowe dane w nowej wersji',
        'koniec sprawy',
      ])
        expect([text, why(text, ['Teodozja Krzemieniecka', 'Jan Nowak', 'Nowa'])]).toEqual([
          text,
          undefined,
        ]);
    });

    it('a word that the client has too is not looked for alone, in any case', () => {
      const names = wordsOf('Meble Kowalscy', 'Sklep Kowalskiego');
      expect(why('dane Kowalskiej', ['Ewa Kowalska'], names)).toBeUndefined();
      expect(why('dane Ewy Kowalskiej', ['Ewa Kowalska'], names)).toBe('person');
      expect(sharesWord('Ewa Kowalska', names)).toBe(true);
      expect(sharesWord('Ewa Pietruszka', names)).toBe(false);
    });

    it.each([
      ['a zero-width space', 'pani Krzemie\u200bniecka'],
      ['a soft hyphen', 'pani Krzemie\u00adniecka'],
      ['a filler that is an empty letter', 'pani Krzemie\u3164niecka'],
      ['a control character', 'pani Krzemie\u0001niecka'],
      ['Cyrillic letters', 'pani Krz\u0435mi\u0435ni\u0435ck\u0430'],
      ['Cyrillic capitals', 'PANI \u041aRZ\u0415MI\u0415NIECK\u0410'],
      ['Greek letters', 'pani Krzemienieck\u03b1'],
      ['a dotless i', 'pani Krzem\u0131eniecka'],
    ])('%s', (_, text) => {
      expect(why(text)).toBe('person');
    });

    it('an ordinary text in another alphabet names nobody', () => {
      expect(
        why('\u0434\u0430\u043d\u043d\u044b\u0435 \u0443\u0434\u0430\u043b\u0435\u043d\u044b'),
      ).toBeUndefined();
    });

    it('a phone with words between its parts, and with the prefix or without it', () => {
      expect(why('zadzwoń 600, potem 100 i 200')).toBe('person');
      expect(why('tel. 600-100-200')).toBe('person');
      expect(why('0048 600100200')).toBe('person');
      expect(why('600 sztuk, razem 100 paczek po 201')).toBeUndefined();
      expect(why('od 1600 do 100200')).toBeUndefined();
    });

    it('her long number is found also where the program counts, a short one is not', () => {
      const at = (key: string, value: number, known = KNOWN) =>
        findPerson('raport.json', { [key]: value }, known)?.why;
      for (const key of ['count', 'durationMs', 'bytes', 'status', 'size'])
        expect([
          key,
          at(key, 600100200),
          at(key, 48600100200),
          at(key, 1234567, ['1234567']),
        ]).toEqual([key, 'person', 'person', 'person']);
      // a limit that is written down: 833 bytes and customer 833 look the same
      expect(at('size', 833)).toBeUndefined();
      expect(at('numer', 833)).toBe('person');
    });

    it('a limit that is written down: base64 inside base64', () => {
      const once = (t: string) => Buffer.from(t).toString('base64');
      expect(why(once('Teodozja Krzemieniecka'))).toBe('person');
      expect(why(once(once('Teodozja Krzemieniecka')))).toBeUndefined();
    });
  });

  it('a short number is not found by chance in what noise decodes to', () => {
    const refused: string[] = [];
    let tried = 0;
    for (let i = 0; i < 20_000; i++) {
      const noise = Buffer.from(hex(`s ${i}`) + hex(`t ${i}`), 'hex').toString('base64');
      for (const id of ['1', '7', '12']) {
        // The letters themselves may read like "idDSWZl1". Signatures are made after the search, so
        // the command never meets them; the panel leaves their two fields out.
        const raw = new RegExp(`(?:klien|osob|numer|nr|id)\\p{L}*${id}(?![\\p{L}\\d])`, 'iu');
        if (raw.test(noise) || findPerson('raport.json', { note: noise }, []) !== undefined)
          continue;
        tried++;
        if (findPerson('raport.json', { note: noise }, [id]) !== undefined)
          refused.push(`${id} ${noise}`);
      }
    }
    expect(refused).toEqual([]);
    expect(tried).toBeGreaterThan(50_000);
  }, 60_000);

  it('a short number in whole text that was encoded is found', () => {
    const find = (t: string) =>
      findPerson('raport.json', { note: Buffer.from(t).toString('base64') }, ['1'])?.why;
    expect([find('klient nr 1'), find('users.id=1 ok')]).toEqual(['person', 'person']);
    expect(find('pozycja 1 z listy')).toBeUndefined();
  });

  it('a long text stays fast', () => {
    for (const text of ['a'.repeat(400_000), '%41'.repeat(130_000), `nr${' '.repeat(400_000)}`])
      expect(note(text)).toBeUndefined();
  }, 10_000);
});

it('each form takes the whole value', () => {
  for (const [name, form] of Object.entries(FORMS)) {
    expect(form.source.startsWith('^') && form.source.endsWith('$'), name).toBe(true);
    expect(form.test(''), name).toBe(false);
  }
});
