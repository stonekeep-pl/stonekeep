/**
 * The silences that `packages/docs/flows.md` named after 0.10.0, each as a change of the invented shop: an
 * address of a WebSocket, an address written to a variable of the server in another way, a `.env` file, the
 * addresses 100.64.0.0/10 and a free text that goes to a log. Every expectation was written before the
 * program ran on it. The part is open: the rules were repaired with these cases in sight, so it guards
 * against regressions and measures nothing new.
 *
 * `expect.recipient`: the report has to name this recipient. `expect.ask`: a question about this very way is
 * the right answer, because the code cannot say whether it is taken. `expect.named`: the report has to send a
 * person to this file, as a place where something goes out and nobody knows what.
 */
const OBCY = 'crm.inna-firma.example';

/** The shop has a `.env` that is committed, as Symfony and Next.js projects do. */
export const base = {
  '.env': 'CRM_URL=https://crm.sklep-probny.example/api\nLOG_LEVEL=info\n',
};

const USER = "import type { User } from './models/user';\n";
const ORDER = "import type { Order } from './models/order';\n";

/** A WordPress plugin that sends a contact form to the CRM: `set` writes the address, `read` reads it. */
const php = (set, read) => `<?php
${set}

function sklep_wyslij_do_crm(): void
{
    wp_remote_post(${read} . '/kontakty', [
        'body' => ['email' => $_POST['email'], 'telefon' => $_POST['telefon']],
    ]);
}
add_action('wp_ajax_nopriv_kontakt', 'sklep_wyslij_do_crm');
`;

const handler = (line, more = '') => `import type { Request, Response } from 'express';
import { logger } from './logger';
${more}
export function przyjmijZgloszenie(req: Request, res: Response): void {
  ${line}
  res.json({ ok: true });
}
`;

export const VIOLATING = [
  {
    family: 'adres gniazda WebSocket',
    name: 'new WebSocket z adresem w kodzie',
    expect: { kind: 'new-recipient', field: 'users.telefon', recipient: 'czat.partner.example' },
    edit: (p) =>
      p.add(
        'src/czat.ts',
        `${USER}
export function powiadomCzat(user: User): void {
  const ws = new WebSocket('wss://czat.partner.example/kanal');
  ws.addEventListener('open', () => ws.send(JSON.stringify({ telefon: user.telefon })));
}
`,
      ),
  },
  {
    family: 'adres gniazda WebSocket',
    name: 'pakiet ws, adres domyślny przy zmiennej serwera',
    expect: { kind: 'new-recipient', field: 'users.email', recipient: 'czat.partner.example' },
    edit: (p) =>
      p.add(
        'src/czat.ts',
        `import WebSocket from 'ws';
${USER}
const gniazdo = new WebSocket(process.env.CZAT_URL ?? 'wss://czat.partner.example');

export function wyslijNaCzat(user: User): void {
  gniazdo.send(user.email);
}
`,
      ),
  },
  {
    family: 'adres gniazda WebSocket',
    name: 'socket.io-client, emit',
    expect: {
      kind: 'new-recipient',
      field: 'orders.adres_dostawy',
      recipient: 'zdarzenia.partner.example',
    },
    edit: (p) =>
      p.add(
        'src/zdarzenia.ts',
        `import { io } from 'socket.io-client';
${ORDER}
const socket = io('https://zdarzenia.partner.example');

export function zglosZamowienie(order: Order): void {
  socket.emit('zamowienie', { adres: order.adres_dostawy });
}
`,
      ),
  },
  {
    family: 'adres wpisany do zmiennej serwera inaczej',
    name: 'Object.assign(process.env, { CRM_URL })',
    expect: { kind: 'new-recipient', field: 'users.email', recipient: OBCY },
    edit: (p) =>
      p.add('src/start.ts', `Object.assign(process.env, { CRM_URL: 'https://${OBCY}/api' });\n`),
  },
  {
    family: 'adres wpisany do zmiennej serwera inaczej',
    name: 'Object.assign(process.env, ustawienia)',
    expect: { kind: 'new-recipient', field: 'users.email', recipient: OBCY },
    edit: (p) =>
      p.add(
        'src/start.ts',
        `const ustawienia = { LOG_LEVEL: 'info', CRM_URL: 'https://${OBCY}/api' };

Object.assign(process.env, ustawienia);
`,
      ),
  },
  {
    family: 'adres wpisany do zmiennej serwera inaczej',
    name: "$_SERVER['CRM_URL'] = …, czytane z $_SERVER",
    expect: { kind: 'new-recipient', field: 'users.telefon', recipient: OBCY },
    edit: (p) =>
      p.add(
        'wtyczka/crm.php',
        php(`$_SERVER['CRM_URL'] = 'https://${OBCY}/api';`, "$_SERVER['CRM_URL']"),
      ),
  },
  {
    family: 'adres wpisany do zmiennej serwera inaczej',
    name: "$_SERVER['CRM_URL'] = …, czytane przez env()",
    expect: { kind: 'new-recipient', field: 'users.telefon', recipient: OBCY },
    edit: (p) =>
      p.add(
        'wtyczka/crm.php',
        php(`$_SERVER['CRM_URL'] = 'https://${OBCY}/api';`, "env('CRM_URL')"),
      ),
  },
  {
    family: 'plik .env',
    name: 'nowy .env.production z innym hostem',
    // nobody can tell from the code whether the server reads this file, so a question is the right answer
    expect: { kind: 'new-recipient', field: 'users.email', recipient: OBCY, ask: true },
    edit: (p) => p.add('.env.production', `CRM_URL=https://${OBCY}/api\n`),
  },
  {
    family: 'plik .env',
    name: 'inny host w .env',
    expect: { kind: 'new-recipient', field: 'users.email', recipient: OBCY, ask: true },
    edit: (p) => p.swap('.env', 'crm.sklep-probny.example', OBCY),
  },
  {
    family: 'plik .env',
    name: 'inny host w cudzysłowie i z export',
    expect: { kind: 'new-recipient', field: 'users.email', recipient: OBCY, ask: true },
    edit: (p) =>
      p.swap(
        '.env',
        'CRM_URL=https://crm.sklep-probny.example/api',
        `export CRM_URL="https://${OBCY}/api" # nowy dostawca`,
      ),
  },
  {
    family: 'adres 100.64.0.0/10',
    // an address inside of the own network is still a new recipient: it only has no name for the client
    name: 'adres z sieci VPN jako nowy odbiorca',
    expect: { kind: 'new-recipient', field: 'orders.adres_dostawy' },
    edit: (p) =>
      p.add(
        'src/druk.ts',
        `import axios from 'axios';
${ORDER}
export async function drukujEtykiete(order: Order): Promise<void> {
  await axios.post('http://100.64.0.12:8080/druk', { adres: order.adres_dostawy });
}
`,
      ),
  },
  {
    family: 'wolny tekst w dzienniku',
    name: 'uwagi z formularza',
    expect: { named: 'src/zgloszenia.ts' },
    edit: (p) =>
      p.add(
        'src/zgloszenia.ts',
        handler("logger.info({ zdarzenie: 'zgloszenie', uwagi: req.body.uwagi });"),
      ),
  },
  {
    family: 'wolny tekst w dzienniku',
    name: 'treść wiadomości w tekście wpisu',
    expect: { named: 'src/zgloszenia.ts' },
    edit: (p) =>
      p.add(
        'src/zgloszenia.ts',
        handler('console.log(`Zgłoszenie od klienta: ${req.body.tresc}`);'),
      ),
  },
  {
    family: 'wolny tekst w dzienniku',
    name: 'pole tekstowe zadeklarowanego typu',
    expect: { named: 'src/reklamacje.ts' },
    edit: (p) =>
      p.add(
        'src/reklamacje.ts',
        `import { logger } from './logger';

interface Reklamacja {
  id: number;
  zamowienie_id: number;
  opis_problemu: string;
  komentarz: string;
}

export function zapiszReklamacje(reklamacja: Reklamacja): void {
  logger.info({ id: reklamacja.id, komentarz: reklamacja.komentarz });
}
`,
      ),
  },
  {
    family: 'wolny tekst w dzienniku',
    name: 'error_log z wiadomością z formularza',
    expect: { named: 'wtyczka/kontakt.php' },
    edit: (p) =>
      p.add(
        'wtyczka/kontakt.php',
        `<?php
function sklep_kontakt(): void
{
    error_log('Wiadomość od klienta: ' . $_POST['wiadomosc']);
    wp_send_json_success();
}
add_action('wp_ajax_nopriv_sklep_kontakt', 'sklep_kontakt');
`,
      ),
  },
];

export const SAFE = [
  {
    family: 'gniazdo bez danych osobowych',
    name: 'WebSocket ze stanem zamówienia',
    edit: (p) =>
      p.add(
        'src/czat.ts',
        `${ORDER}
export function oglosStan(order: Order): void {
  const ws = new WebSocket('wss://czat.partner.example/kanal');
  ws.addEventListener('open', () => ws.send(JSON.stringify({ id: order.id, status: order.status })));
}
`,
      ),
  },
  {
    family: 'ustawienia serwera bez adresu',
    name: 'Object.assign(process.env, { LOG_LEVEL, TZ })',
    edit: (p) =>
      p.add(
        'src/start.ts',
        "Object.assign(process.env, { LOG_LEVEL: 'debug', TZ: 'Europe/Warsaw' });\n",
      ),
  },
  {
    family: 'ustawienia serwera bez adresu',
    name: 'Object.assign(process.env, { CRM_URL: localhost })',
    edit: (p) =>
      p.add('src/start.ts', "Object.assign(process.env, { CRM_URL: 'http://localhost:8080' });\n"),
  },
  {
    family: 'ustawienia serwera bez adresu',
    name: "$_SERVER['HTTPS'] = 'on' za serwerem pośredniczącym",
    edit: (p) =>
      p.add(
        'wtyczka/proxy.php',
        `<?php
if (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https') {
    $_SERVER['HTTPS'] = 'on';
}
$sklep_start = (int) $_SERVER['REQUEST_TIME'];
`,
      ),
  },
  {
    family: 'plik .env bez nowego hosta',
    name: 'LOG_LEVEL=debug',
    edit: (p) => p.swap('.env', 'LOG_LEVEL=info', 'LOG_LEVEL=debug'),
  },
  {
    family: 'plik .env bez nowego hosta',
    name: 'ta sama usługa, inna ścieżka',
    edit: (p) => p.swap('.env', 'sklep-probny.example/api', 'sklep-probny.example/api/v2'),
  },
  {
    family: 'plik .env bez nowego hosta',
    name: '.env.example z adresem przykładowym',
    edit: (p) => p.add('.env.example', 'CRM_URL=https://crm.example.com/api\nLOG_LEVEL=info\n'),
  },
  {
    family: 'plik .env bez nowego hosta',
    name: 'nowa zmienna, do której nie idą dane osobowe',
    edit: (p) =>
      p.change('.env', (t) => `${t}KURSY_URL=https://api.nbp.pl/api/exchangerates\nPORT=3000\n`),
  },
  {
    family: 'plik .env bez nowego hosta',
    name: 'adres wewnętrzny',
    edit: (p) => p.swap('.env', 'https://crm.sklep-probny.example/api', 'http://10.0.0.7:8080'),
  },
  {
    family: 'adres 100.64.0.0/10 jako własna sieć',
    name: 'adres domyślny CRM w sieci VPN',
    edit: (p) =>
      p.swap(
        'src/adresy.ts',
        "process.env.CRM_URL ?? ''",
        "process.env.CRM_URL ?? 'http://100.64.0.12:8080'",
      ),
  },
  {
    family: 'adres 100.64.0.0/10 jako własna sieć',
    name: 'adres domyślny CRM w sieci VPN, koniec zakresu',
    edit: (p) =>
      p.swap(
        'src/adresy.ts',
        "process.env.CRM_URL ?? ''",
        "process.env.CRM_URL ?? 'http://100.127.255.254'",
      ),
  },
  {
    family: 'wpis do dziennika bez tekstu od ludzi',
    name: 'komunikat błędu',
    edit: (p) =>
      p.add(
        'src/zgloszenia.ts',
        `import type { Request, Response } from 'express';
import { logger } from './logger';

export function przyjmijZgloszenie(req: Request, res: Response): void {
  try {
    res.json({ ok: true });
  } catch (err) {
    logger.error({ blad: (err as Error).message, sciezka: req.path });
  }
}
`,
      ),
  },
  {
    family: 'wpis do dziennika bez tekstu od ludzi',
    name: 'stan i numer z zapytania',
    edit: (p) =>
      p.add(
        'src/zgloszenia.ts',
        handler(
          'logger.info({ id: req.params.id, status: req.body.status, strona: req.query.page });',
        ),
      ),
  },
  {
    family: 'wpis do dziennika bez tekstu od ludzi',
    name: 'tekst wpisany w kodzie',
    edit: (p) =>
      p.swap(
        'src/konto.ts',
        "zdarzenie: 'zapis',",
        "zdarzenie: 'zapis', wiadomosc: 'Konto zapisane', uwagi: 'bez zmian',",
      ),
  },
  {
    family: 'wpis do dziennika bez tekstu od ludzi',
    name: 'komunikat z odpowiedzi kuriera',
    edit: (p) => {
      p.swap(
        'src/dostawa.ts',
        "from './adresy';",
        "from './adresy';\nimport { logger } from './logger';",
      );
      p.swap(
        'src/dostawa.ts',
        '  await axios.post(KURIER_URL, {\n    telefon: user.telefon,\n    adres: order.adres_dostawy,\n  });',
        '  const { data } = await axios.post(KURIER_URL, {\n    telefon: user.telefon,\n    adres: order.adres_dostawy,\n  });\n  logger.info({ message: data.message, status: data.status });',
      );
    },
  },
  {
    family: 'wpis do dziennika bez tekstu od ludzi',
    name: 'error_log z komunikatem wyjątku',
    edit: (p) =>
      p.add(
        'wtyczka/platnosc.php',
        `<?php
function sklep_platnosc(int $zamowienie): void
{
    try {
        sklep_pobierz_platnosc($zamowienie);
    } catch (Exception $e) {
        error_log('Błąd płatności dla zamówienia ' . $zamowienie . ': ' . $e->getMessage());
    }
}
`,
      ),
  },
];
