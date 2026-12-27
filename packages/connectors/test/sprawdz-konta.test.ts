/**
 * The dialog for the owner (`scripts/sprawdz-konta.mjs`), with a pretended terminal and stand-ins.
 * It shows what the dialog does with a key: asks for it hidden, hands it to the contract check as a
 * value, and leaves it nowhere. It says nothing about any real provider.
 */
import { spawnSync } from 'node:child_process';
import { PassThrough, Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  contractExitCode,
  runContractCheck,
  type ContractOptions,
  type ContractResult,
} from '../src/contract-check.js';
import { testHttp } from './fakes.js';
import { FA as TRIAL, TOKEN as TRIAL_TOKEN, Trial } from './fakturownia-trial.js';
import { FA, FA_TOKEN, FakeFakturownia, json, type Card } from './polish-fakes.js';

interface Service {
  id: string;
  label: string;
  intro: string[];
  ask: { env: string; label: string; hidden?: boolean; yesNo?: boolean; told?: string[] }[];
}
interface Lib {
  runContractCheck(provider: string, env: Record<string, string>): Promise<ContractResult>;
  contractExitCode(r: ContractResult): 0 | 1 | 2;
}
interface Io {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  args: string[];
  save(file: string, text: string): void;
}
const SCRIPT = fileURLToPath(new URL('../scripts/sprawdz-konta.mjs', import.meta.url));
const { rozmowa, wynikPl, SERVICES } = (await import(pathToFileURL(SCRIPT).href)) as {
  rozmowa: (io: Io, lib: Lib) => Promise<number>;
  wynikPl: (service: Service, result: ContractResult) => string;
  SERVICES: Service[];
};

const server = setupServer();
let calls: string[] = [];
beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' });
  server.events.on('request:start', ({ request }) => {
    calls.push(`${request.method} ${new URL(request.url).host}`);
  });
});
afterAll(() => {
  server.close();
});
beforeEach(() => {
  calls = [];
  server.resetHandlers();
});

const options: ContractOptions = {
  http: testHttp(),
  tag: () => 'abc123def456',
  now: () => new Date('2026-12-27T10:00:00Z'),
};
const lib = (more: ContractOptions = {}): Lib => ({
  runContractCheck: (provider, env) => runContractCheck(provider, env, { ...options, ...more }),
  contractExitCode,
});

/** A terminal that is not one: what was typed, what was shown, and what was done to its mode. */
function terminal(typed: string, o: { tty?: boolean; end?: boolean } = {}) {
  const input = new PassThrough() as PassThrough & {
    isTTY?: boolean;
    setRawMode?: (on: boolean) => void;
  };
  const raw: boolean[] = [];
  input.isTTY = o.tty ?? true;
  input.setRawMode = (on) => {
    raw.push(on);
  };
  let shown = '';
  const output = new Writable({
    write(chunk: Buffer, _e, done) {
      shown += chunk.toString('utf8');
      done();
    },
  }) as Writable & { isTTY?: boolean };
  output.isTTY = o.tty ?? true;
  const saved: { file: string; text: string }[] = [];
  input.write(typed);
  if (o.end) input.end();
  return {
    io: (args: string[] = []): Io => ({
      input,
      output,
      args,
      save: (file, text) => {
        saved.push({ file, text });
      },
    }),
    shown: () => shown,
    saved,
    raw,
  };
}
/** Nothing that was typed as a key is anywhere a person or a program could read it later. */
const nowhere = (t: ReturnType<typeof terminal>, secret: string): void => {
  expect(t.shown()).not.toContain(secret);
  expect(JSON.stringify(t.saved)).not.toContain(secret);
  expect(JSON.stringify(process.env)).not.toContain(secret);
  expect(Object.keys(process.env).filter((k) => k.startsWith('STONEKEEP_CONTRACT_'))).toEqual([]);
};

// ------------------------------------------------------------------ stand-ins

const PAYU = 'https://secure.snd.payu.com';
const PAYU_SECRET = 'payu-client-secret-0123456789abcdef';
/** As the real sandbox answered on 2026-12-27; see contract-check.test.ts. */
const payu = () => [
  http.post(`${PAYU}/pl/standard/user/oauth/authorize`, async ({ request }) => {
    const f = new URLSearchParams(await request.text());
    if (f.get('client_id') !== '300746' || f.get('client_secret') !== PAYU_SECRET)
      return json({ error: 'invalid_client', error_description: 'Bad client credentials' }, 401);
    return json({
      access_token: '00000000-0000-4000-8000-000000000000',
      token_type: 'bearer',
      expires_in: 43199,
      grant_type: f.get('grant_type'),
    });
  }),
  http.get(`${PAYU}/api/v2_1/paymethods`, () =>
    json({ cardTokens: [], payByLinks: [], status: { statusCode: 'SUCCESS' } }),
  ),
  http.delete(`${PAYU}/api/v2_1/tokens/:token`, () =>
    json({ status: { statusCode: 'ERROR_VALUE_INVALID', code: '8062' } }, 403),
  ),
];

const P24_KEY = 'p24-reports-key-0123456789abcdef';
const p24 = () =>
  http.get('https://sandbox.przelewy24.pl/api/v1/testAccess', ({ request }) =>
    request.headers.get('authorization') ===
    `Basic ${Buffer.from(`123456:${P24_KEY}`).toString('base64')}`
      ? json({ data: true, error: '' })
      : json({ error: 'Incorrect authorization' }, 401),
  );

const BL = 'https://baselinker.test';
const BL_TOKEN = '1234-56789-BLTOKENBLTOKENBLTOKEN';
const baselinker = () =>
  http.post(`${BL}/connector.php`, async ({ request }) => {
    if (request.headers.get('x-bltoken') !== BL_TOKEN)
      return json({ status: 'ERROR', error_code: 'ERROR_BAD_TOKEN', error_message: 'Bad token' });
    const method = new URLSearchParams(await request.text()).get('method');
    return json(
      method === 'getOrderSources'
        ? { status: 'SUCCESS', sources: { personal: { 0: 'Osobiście' } } }
        : { status: 'SUCCESS', orders: [] },
    );
  });

// ------------------------------------------------------------------ the dialog

describe('what the dialog says before it asks', () => {
  it('four services, and for each at most four sentences on the account and the key', () => {
    expect(SERVICES.map((s) => s.id)).toEqual(['payu', 'przelewy24', 'fakturownia', 'baselinker']);
    for (const s of SERVICES) {
      expect(s.intro.length).toBeGreaterThan(1);
      expect(s.intro.length).toBeLessThanOrEqual(4);
      // one sentence each: a full stop at the end and none in the middle but in an address
      for (const sentence of s.intro)
        expect(sentence.replace(/[\w-]+(\.[\w-]+)+/g, 'x')).toMatch(/^[^.!?]+\.$/);
      expect(JSON.stringify(s)).not.toContain('—');
      expect(s.ask.some((f) => f.hidden === true)).toBe(true);
    }
  });

  it('the public point of sale of PayU is named as a place in its documentation, not copied', () => {
    const text = JSON.stringify(SERVICES);
    expect(text).toContain('PayU podaje w swojej dokumentacji');
    expect(text).not.toMatch(/[0-9a-f]{32}/);
  });
});

describe('PayU, with answers shaped as those of the real sandbox', () => {
  it('asks, hides the secret, checks, and says in Polish what was confirmed', async () => {
    server.use(...payu());
    const t = terminal(`1\r300746\r${PAYU_SECRET}\rnie\r`);
    const code = await rozmowa(t.io(), lib());
    expect(code).toBe(0);
    expect(t.shown()).toContain('PayU: sprawdzono na secure.snd.payu.com (2026-12-27).');
    expect(t.shown()).toContain('Potwierdzono (6):');
    expect(t.shown()).toContain('+ logowanie punktu płatności (client_id i client_secret)');
    expect(t.shown()).toMatch(/Inaczej, niż zakłada program \(0\):\n {2}nic/);
    expect(t.shown()).toContain('Usunięcie prawdziwego tokenu karty zostaje niesprawdzone');
    // what is not a key is shown as it is typed; the key is not
    expect(t.shown()).toContain('same cyfry): 300746');
    expect(t.shown()).toContain('(wpisywane znaki nie będą widoczne): \n');
    expect(new Set(calls)).toEqual(
      new Set([
        'POST secure.snd.payu.com',
        'GET secure.snd.payu.com',
        'DELETE secure.snd.payu.com',
      ]),
    );
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0]?.file).toMatch(/stonekeep-contract-payu\.json$/);
    expect(JSON.parse(t.saved[0]?.text ?? '{}')).toMatchObject({ provider: 'payu', checked: true });
    expect(t.raw).toEqual([true, false]);
    nowhere(t, PAYU_SECRET);
  });

  it('the service can be named in the command, and the file too', async () => {
    server.use(...payu());
    const t = terminal(`300746\r${PAYU_SECRET}\rnie\r`);
    expect(await rozmowa(t.io(['payu', '--out', 'wynik.json']), lib())).toBe(0);
    expect(t.shown()).not.toContain('Którą usługę sprawdzić');
    expect(t.saved[0]?.file).toMatch(/wynik\.json$/);
    nowhere(t, PAYU_SECRET);
  });

  it('a key that was corrected with backspace, or pasted with both line ends, is the key', async () => {
    server.use(...payu());
    const t = terminal(`1\r\n300746\r\n${PAYU_SECRET}XY\u007f\b\u001b[D\r\nnie\r\n`);
    expect(await rozmowa(t.io(), lib())).toBe(0);
    nowhere(t, PAYU_SECRET);
  });

  it('keys of a production point of sale reach the sandbox only, and are refused there', async () => {
    server.use(...payu());
    const live = 'payu-production-secret-fedcba987654';
    const t = terminal(`1\r145227\r${live}\rnie\r`);
    expect(await rozmowa(t.io(), lib())).toBe(1);
    expect(calls).toEqual(['POST secure.snd.payu.com']);
    expect(t.shown()).toContain('NICZEGO NIE POTWIERDZONO');
    expect(t.shown()).toContain('Usługa odrzuciła klucz');
    nowhere(t, live);
  });
});

describe('a wrong key', () => {
  it('Przelewy24: says that the key was refused, and that this is not a pass', async () => {
    server.use(p24());
    const wrong = 'p24-wrong-key-fedcba9876543210';
    const t = terminal(`2\r123456\r${wrong}\r`);
    expect(await rozmowa(t.io(), lib())).toBe(1);
    expect(t.shown()).toContain('NICZEGO NIE POTWIERDZONO. To nie jest wynik pozytywny.');
    expect(t.shown()).toContain('Usługa odrzuciła klucz');
    expect(t.shown()).toContain('! logowanie numerem punktu i kluczem do raportów (HTTP 401)');
    expect(calls).toEqual(['GET sandbox.przelewy24.pl']);
    nowhere(t, wrong);
  });

  it('Przelewy24: the right key is a pass of the login and of nothing more', async () => {
    server.use(p24());
    const t = terminal(`przelewy24\r123456\r${P24_KEY}\r`);
    expect(await rozmowa(t.io(), lib())).toBe(0);
    expect(t.shown()).toContain('Potwierdzono (3):');
    expect(t.shown()).toContain('Sprawdzono tylko logowanie');
    nowhere(t, P24_KEY);
  });

  it('BaseLinker: a token that the service does not know, refused with HTTP 200', async () => {
    server.use(baselinker());
    const wrong = '9999-99999-NOTTHETOKENNOTTHETOKEN';
    const t = terminal(`4\r${wrong}\rtest\rnie\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: BL }))).toBe(1);
    // BaseLinker says it with HTTP 200 and status ERROR, so the shape of the answer is still seen
    expect(t.shown()).toContain('Usługa odrzuciła klucz');
    expect(t.shown()).toContain('! logowanie tokenem w nagłówku X-BLToken (HTTP 200)');
    expect(calls).toEqual(['POST baselinker.test']);
    nowhere(t, wrong);
  });
});

describe('an account that is not a test one: nothing is called', () => {
  it('Fakturownia: a name without the word test', async () => {
    const t = terminal(`3\rmojafirma\r${FA_TOKEN}\rnie\rnie\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: FA }))).toBe(2);
    expect(calls).toEqual([]);
    expect(t.shown()).toContain(
      'Fakturownia: NICZEGO NIE SPRAWDZONO. To nie jest wynik pozytywny.',
    );
    expect(t.shown()).toContain('konto Fakturowni nie jest kontem testowym');
    nowhere(t, FA_TOKEN);
  });

  it.each(['tak', 'TEST', 'produkcja', ''])(
    'BaseLinker: „%s” is not the word that says it is a test account',
    async (answer) => {
      const t = terminal(`4\r${BL_TOKEN}\r${answer}\rnie\r`);
      expect(await rozmowa(t.io(), lib({ standInBaseUrl: BL }))).toBe(2);
      expect(calls).toEqual([]);
      expect(t.shown()).toContain('NICZEGO NIE SPRAWDZONO');
      nowhere(t, BL_TOKEN);
    },
  );

  it('Przelewy24: a point number that is no number', async () => {
    const t = terminal(`2\rsklep\r${P24_KEY}\r`);
    expect(await rozmowa(t.io(), lib())).toBe(2);
    expect(calls).toEqual([]);
    nowhere(t, P24_KEY);
  });
});

describe('test accounts of services without a sandbox', () => {
  it('Fakturownia: an empty test account, one invented client made and removed', async () => {
    const fa = new FakeFakturownia();
    fa.invoices = [];
    server.use(
      http.post(`${FA}/clients.json`, async ({ request }) => {
        const { client } = (await request.json()) as { client: Record<string, unknown> };
        const made: Card = { ...client, id: 900 };
        fa.cards.push(made);
        return json(made, 201);
      }),
      ...fa.handlers(),
    );
    const before = fa.cards.length;
    const t = terminal(`3\rstonekeep-test\r${FA_TOKEN}\r\rnie\r`);
    // the stand-in searches by a part of an address, which the check reports as a difference
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: FA }))).toBe(1);
    expect(fa.cards).toHaveLength(before);
    expect(t.shown()).toContain('+ usunięty klient naprawdę znika (odpowiedź 404)');
    expect(t.shown()).toContain('! wyszukiwanie nie dopasowuje części adresu e-mail');
    expect(t.shown()).not.toContain('UWAGA: rekord testowy');
    expect(t.shown()).toContain('Faktury zostają niesprawdzone');
    expect(fa.writes.filter((w) => w.includes('invoices'))).toEqual([]);
    nowhere(t, FA_TOKEN);
  });

  it('Fakturownia: asked plainly, and with „tak” two proformas are made and removed', async () => {
    const trial = new Trial();
    server.use(...trial.handlers());
    const t = terminal(`3\rstonekeep-test\r${TRIAL_TOKEN}\rmoże\rtak\rnie\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: TRIAL }))).toBe(0);
    expect(t.shown()).toContain(
      'Czy sprawdzić też faktury? Program doda dwie wymyślone faktury i je usunie. Wpisz tak albo nie: może',
    );
    expect(t.shown()).toContain('Wpisz tak albo nie.\n');
    expect(t.shown()).toContain('Proformy Fakturownia nie wysyła do KSeF');
    expect(t.shown()).toContain(
      '+ lista faktur jednego klienta zawiera tylko jego faktury, z pozycjami',
    );
    expect(t.shown()).toContain(
      '+ faktura zachowuje dane nabywcy także wtedy, gdy ktoś usunie kartę klienta (klient usunięty, faktura została z danymi nabywcy)',
    );
    expect(t.shown()).toContain('Sprawdzono na fakturach proforma. Zwykłej faktury VAT');
    expect(t.shown()).toContain('Uwagi:');
    expect(t.shown()).not.toContain('UWAGA');
    expect(trial.calls.filter((c) => c === 'POST /invoices.json')).toHaveLength(2);
    expect(trial.invoices).toEqual([]);
    expect(trial.clients).toEqual([]);
    expect(t.shown()).not.toContain('@');
    nowhere(t, TRIAL_TOKEN);
  });

  it('Fakturownia: an invoice that could not be removed is named with the place to look', async () => {
    const trial = new Trial();
    trial.invoiceDeletion = 'refused';
    server.use(...trial.handlers());
    const t = terminal(`3\rstonekeep-test\r${TRIAL_TOKEN}\rtak\rnie\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: TRIAL }))).toBe(1);
    expect(t.shown()).toContain('UWAGA: w usłudze mogło zostać to, co niżej.');
    expect(t.shown()).toMatch(/! faktura proforma o identyfikatorze \d+, nabywca „Contract Check/);
    expect(t.shown()).toContain('(zakładka Przychody)');
    nowhere(t, TRIAL_TOKEN);
  });

  it('Fakturownia: with „tak” on an account that has an invoice nothing is written', async () => {
    const trial = new Trial();
    trial.invoices = [{ id: 1, client_id: 7, kind: 'vat', buyer_name: 'Alice Liddell' }];
    server.use(...trial.handlers());
    const t = terminal(`3\rstonekeep-test\r${TRIAL_TOKEN}\rtak\rnie\r`);
    await rozmowa(t.io(), lib({ standInBaseUrl: TRIAL }));
    expect(t.shown()).toContain(
      'faktury, które nie pochodzą z tego sprawdzenia (1), więc niczego nie zapisano',
    );
    expect(trial.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
    nowhere(t, TRIAL_TOKEN);
  });

  it('BaseLinker: three reads, nothing written', async () => {
    server.use(baselinker());
    const t = terminal(`4\r${BL_TOKEN}\rtest\rnie\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: BL }))).toBe(0);
    expect(calls).toEqual(['POST baselinker.test', 'POST baselinker.test', 'POST baselinker.test']);
    expect(t.shown()).toContain('Zapis i usuwanie zostają niesprawdzone');
    nowhere(t, BL_TOKEN);
  });
});

describe('an interrupted dialog', () => {
  it.each([
    ['Ctrl+C in the middle of the key', `1\r300746\r${PAYU_SECRET.slice(0, 12)}\u0003`],
    ['Ctrl+D before the key', '1\r300746\r\u0004'],
    ['Ctrl+C at the first question', '\u0003'],
  ])('%s: nothing is called, nothing is saved, the terminal is given back', async (_n, typed) => {
    server.use(...payu());
    const t = terminal(typed);
    expect(await rozmowa(t.io(), lib())).toBe(2);
    expect(t.shown()).toContain('Przerwano. Niczego nie wywołano i niczego nie zapisano.');
    expect(calls).toEqual([]);
    expect(t.saved).toEqual([]);
    expect(t.raw).toEqual([true, false]);
    nowhere(t, PAYU_SECRET.slice(0, 12));
  });

  it('a terminal that closes in the middle', async () => {
    server.use(...payu());
    const t = terminal(`1\r300746\r${PAYU_SECRET.slice(0, 12)}`, { end: true });
    expect(await rozmowa(t.io(), lib())).toBe(2);
    expect(calls).toEqual([]);
    expect(t.saved).toEqual([]);
    nowhere(t, PAYU_SECRET.slice(0, 12));
  });
});

describe('without a terminal', () => {
  it('reads nothing, calls nothing and explains', async () => {
    server.use(...payu());
    const t = terminal(`1\r300746\r${PAYU_SECRET}\rnie\r`, { tty: false });
    expect(await rozmowa(t.io(), lib())).toBe(2);
    expect(t.shown()).toContain('To polecenie działa tylko w oknie terminala');
    expect(t.shown()).toContain('Niczego nie wywołano i niczego nie sprawdzono.');
    expect(calls).toEqual([]);
    expect(t.saved).toEqual([]);
    expect(t.raw).toEqual([]);
    nowhere(t, PAYU_SECRET);
  });

  it('the command itself, with the keys piped in: exit 2 and no key in what it prints', () => {
    const r = spawnSync(process.execPath, [SCRIPT, 'payu'], {
      input: `300746\n${PAYU_SECRET}\n`,
      encoding: 'utf8',
      env: { ...process.env, STONEKEEP_CONTRACT_PAYU_CLIENT_SECRET: PAYU_SECRET },
    });
    expect(r.status).toBe(2);
    expect(r.stdout).toContain('To polecenie działa tylko w oknie terminala');
    expect(r.stdout + r.stderr).not.toContain(PAYU_SECRET);
  });

  it('a key put into the command is refused and not repeated', async () => {
    const t = terminal('');
    expect(await rozmowa(t.io(['payu', PAYU_SECRET]), lib())).toBe(2);
    expect(t.shown()).toContain('Kluczy nie podaje się w poleceniu');
    expect(calls).toEqual([]);
    nowhere(t, PAYU_SECRET);
    const other = terminal('');
    expect(await rozmowa(other.io([`--key=${PAYU_SECRET}`]), lib())).toBe(2);
    nowhere(other, PAYU_SECRET);
  });
});

describe('a result that should never be', () => {
  const service = SERVICES[0] as Service;
  const result = (more: Partial<ContractResult>): ContractResult => ({
    version: 1,
    provider: 'payu',
    date: '2026-12-27',
    checked: true,
    host: 'secure.snd.payu.com',
    cleanedUp: null,
    assumptions: [{ id: 'token', result: 'seen', note: 'HTTP 200' }],
    ...more,
  });

  it('a key inside the result is neither shown nor saved', async () => {
    const t = terminal(`1\r300746\r${PAYU_SECRET}\rnie\r`);
    const leaking: Lib = {
      runContractCheck: (_p, env) =>
        Promise.resolve(
          result({
            assumptions: [
              {
                id: 'token',
                result: 'seen',
                note: env['STONEKEEP_CONTRACT_PAYU_CLIENT_SECRET'] ?? '',
              },
            ],
          }),
        ),
      contractExitCode,
    };
    expect(await rozmowa(t.io(), leaking)).toBe(1);
    expect(t.saved).toEqual([]);
    nowhere(t, PAYU_SECRET);
  });

  it('an error with a key in its text is not repeated', async () => {
    const t = terminal(`1\r300746\r${PAYU_SECRET}\rnie\r`);
    const failing: Lib = {
      runContractCheck: (_p, env) =>
        Promise.reject(new Error(`boom ${env['STONEKEEP_CONTRACT_PAYU_CLIENT_SECRET'] ?? ''}`)),
      contractExitCode,
    };
    expect(await rozmowa(t.io(), failing)).toBe(2);
    expect(t.shown()).toContain('Sprawdzenie przerwał nieoczekiwany błąd');
    expect(t.saved).toEqual([]);
    nowhere(t, PAYU_SECRET);
  });

  it('a record that may have stayed at the provider is said loudly', () => {
    const text = wynikPl(service, result({ cleanedUp: false }));
    expect(text).toContain('UWAGA: rekord testowy mógł zostać w usłudze');
    expect(wynikPl(service, result({ cleanedUp: true }))).not.toContain('UWAGA');
  });

  it('nothing in the dialog is an em dash', () => {
    expect(wynikPl(service, result({}))).not.toContain('—');
  });
});

describe('the part in which the program itself works on the account', () => {
  it('each of the three services asks for it separately and says what it will and will not do', () => {
    const asks = (id: string) =>
      SERVICES.find((s) => s.id === id)?.ask.find((f) => f.env.endsWith('_CONNECTOR'));
    for (const id of ['payu', 'fakturownia', 'baselinker']) {
      expect(asks(id)?.yesNo, id).toBe(true);
      expect(asks(id)?.label, id).toContain('sam program');
      expect(JSON.stringify(asks(id)), id).not.toContain('—');
    }
    expect(asks('przelewy24')).toBeUndefined();
    expect(asks('fakturownia')?.told?.join(' ')).toContain(
      'Faktur program nie zmienia ani nie usuwa',
    );
    expect(asks('baselinker')?.told?.join(' ')).toContain('tylko trzy metody odczytu');
    expect(asks('payu')?.told?.join(' ')).toContain('niczego nie usunie');
  });

  it('Fakturownia with „tak”: what the program did is listed in plain words, and the account is empty again', async () => {
    const trial = new Trial();
    server.use(...trial.handlers());
    const t = terminal(`3\rstonekeep-test\r${TRIAL_TOKEN}\rnie\rchyba\rtak\r`);
    expect(
      await rozmowa(
        t.io(['fakturownia', '--out', 'wynik.json'].slice(1)),
        lib({ standInBaseUrl: TRIAL }),
      ),
    ).toBe(0);
    expect(t.shown()).toContain('Wpisz tak albo nie.\n');
    expect(t.shown()).toContain(
      'Sam program na tym koncie (zapytania wysyłał Stonekeep, a nie sprawdzenie):',
    );
    expect(t.shown()).toContain('Zrobił na wymyślonych wpisach to, co powinien (11):');
    expect(t.shown()).toContain(
      '+ usunięcie karty klienta, który nie ma faktur (karta bez faktur usunięta',
    );
    expect(t.shown()).toContain('+ wyczyszczenie danych kontaktowych na karcie klienta z fakturą');
    expect(t.shown()).toContain('+ ostrzeżenie o fakturach, do których nie prowadzi żadna karta');
    expect(t.shown()).toContain('przypomnienie o wydatkach i dokumentach magazynowych');
    expect(t.shown()).toContain('Zrobił coś innego, niż powinien (0):');
    expect(t.shown()).not.toContain('UWAGA');
    expect(t.shown()).not.toContain('@');
    expect(trial.clients).toEqual([]);
    expect(trial.invoices).toEqual([]);
    const saved = JSON.parse(t.saved[0]?.text ?? '{}') as { connector?: unknown[] };
    expect(saved.connector).toHaveLength(12);
    nowhere(t, TRIAL_TOKEN);
  });

  it('Fakturownia: a service on which the program’s change touches the invoice ends as a difference', async () => {
    const trial = new Trial();
    trial.cardChangesInvoice = true;
    server.use(...trial.handlers());
    const t = terminal(`3\rstonekeep-test\r${TRIAL_TOKEN}\rnie\rtak\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: TRIAL }))).toBe(1);
    expect(t.shown()).toContain('Zrobił coś innego, niż powinien (2):');
    // beside a difference stands what was seen, never the sentence about the expected course
    expect(t.shown()).toContain(
      '! ponowny odczyt karty i porównanie faktury po zmianie (E, erase: ',
    );
    expect(t.shown()).toContain('sprawdzenie odczytało: faktura wygląda inaczej albo jej nie ma)');
    nowhere(t, TRIAL_TOKEN);
  });

  it('PayU with „tak”: the program read an empty list, and that is said to prove little', async () => {
    server.use(...payu());
    const t = terminal(`1\r300746\r${PAYU_SECRET}\rtak\r`);
    expect(await rozmowa(t.io(), lib())).toBe(0);
    expect(t.shown()).toContain('Zrobił na wymyślonych wpisach to, co powinien (0):');
    expect(t.shown()).toContain(
      'Uruchomił i niczego nie znalazł, bo nie było czego szukać (2). To nie dowodzi, że znajdzie prawdziwy wpis:',
    );
    expect(t.shown()).toContain('+ odczyt listy zapisanych kart klienta');
    expect(t.shown()).toContain('- usunięcie zapisanej karty');
    expect(calls.filter((c) => c.startsWith('DELETE'))).toHaveLength(1);
    nowhere(t, PAYU_SECRET);
  });

  it('BaseLinker with „tak”: search and copy by the program, reading only', async () => {
    server.use(baselinker());
    const t = terminal(`4\r${BL_TOKEN}\rtest\rtak\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: BL }))).toBe(0);
    expect(t.shown()).toContain('+ wyszukanie zamówień po adresie e-mail');
    expect(t.shown()).toContain('+ kopia danych z zamówień (kopia bez zamówień)');
    expect(new Set(calls)).toEqual(new Set(['POST baselinker.test']));
    nowhere(t, BL_TOKEN);
  });

  it('without „tak” the result has no such part', async () => {
    server.use(baselinker());
    const t = terminal(`4\r${BL_TOKEN}\rtest\r\r`);
    expect(await rozmowa(t.io(), lib({ standInBaseUrl: BL }))).toBe(0);
    expect(t.shown()).not.toContain('Sam program na tym koncie');
  });
});
