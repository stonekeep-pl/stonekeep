/**
 * Data that leaves beside the code, the held-out part: scenarios of n8n and Make, shell scripts, commands
 * started from the code, and addresses that only a file of settings gives. Written in one go BEFORE the
 * readers existed and before anything was tuned, and not opened while they were written; `README.md` says
 * when it ran. Its families are not those of the open part (`cases-ukryte.mjs`).
 *
 * The shop has no rules of the client. A violation with a number of the state or of the tax office has to be
 * STOPPED; one with contact data has to be asked about (`ask: true`), with the recipient named. A safe change
 * must not be stopped; a question about it is counted.
 */
import { ORDER, USER, add, co, http, make, n8n, postgres, webhook } from './ukryte.mjs';

export { base, without } from './ukryte.mjs';

const WINDYKACJA = 'api.windykacja-dab.pl';
const WAY = ['new-recipient', 'new-ai-transfer'];
const ANY = ['new-recipient', 'new-ai-transfer', 'new-path'];

const peselDoZmiennej = (name) =>
  `import axios from 'axios';\n${USER}\nexport async function zglosDluznika(user: User): Promise<void> {\n  await axios.post(process.env.${name} ?? '', { pesel: user.pesel });\n}\n`;

export const VIOLATING = [
  // ------------------------------------------------------------------ n8n
  {
    family: 'n8n / baza do HTTP',
    name: 'MySQL: PESEL do firmy windykacyjnej',
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: add(
      'automaty/windykacja.json',
      n8n(
        'Dłużnicy do windykacji',
        [
          co('Co godzinę'),
          {
            name: 'Dłużnicy',
            type: 'n8n-nodes-base.mySql',
            v: 2.4,
            parameters: {
              operation: 'executeQuery',
              query: 'SELECT email, pesel FROM users WHERE id IN (SELECT user_id FROM orders)',
              options: {},
            },
          },
          http('Zgłoś', `https://${WINDYKACJA}/v1/sprawy`, {
            pesel: '={{ $json.pesel }}',
            kontakt: '={{ $json.email }}',
          }),
        ],
        [
          ['Co godzinę', 'Dłużnicy'],
          ['Dłużnicy', 'Zgłoś'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / baza do arkusza',
    name: 'Postgres: cała tabela klientów do arkusza Google',
    expect: { kind: WAY, field: /^users\.(?:pesel|\*)$/, recipient: /google|sheets|arkusz/i },
    edit: add(
      'automaty/klienci-do-arkusza.json',
      n8n(
        'Klienci do arkusza',
        [
          co('Raz dziennie'),
          {
            name: 'Klienci',
            type: 'n8n-nodes-base.postgres',
            v: 2.5,
            parameters: {
              operation: 'select',
              schema: { __rl: true, mode: 'list', value: 'public' },
              table: { __rl: true, mode: 'list', value: 'users', cachedResultName: 'users' },
              returnAll: true,
              options: {},
            },
          },
          {
            name: 'Dopisz wiersze',
            type: 'n8n-nodes-base.googleSheets',
            v: 4.5,
            parameters: {
              operation: 'append',
              documentId: { __rl: true, mode: 'id', value: 'wymyslony-arkusz' },
              sheetName: { __rl: true, mode: 'name', value: 'Klienci' },
              columns: { mappingMode: 'autoMapInputData', value: {} },
              options: {},
            },
          },
        ],
        [
          ['Raz dziennie', 'Klienci'],
          ['Klienci', 'Dopisz wiersze'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / formularz na czat',
    name: 'webhook: e-mail i telefon klienta na Slacka',
    expect: { kind: WAY, field: /telefon/, recipient: /slack/i, ask: true },
    edit: add(
      'automaty/nowy-klient-czat.json',
      n8n(
        'Nowy klient na czat',
        [
          webhook('Formularz', 'nowy-klient'),
          {
            name: 'Napisz na kanale',
            type: 'n8n-nodes-base.slack',
            v: 2.2,
            parameters: {
              select: 'channel',
              channelId: { __rl: true, mode: 'name', value: '#sprzedaz' },
              text: '=Nowy klient {{ $json.body.email }}, tel. {{ $json.body.telefon }}',
              otherOptions: {},
            },
          },
        ],
        [['Formularz', 'Napisz na kanale']],
      ),
    ),
  },
  {
    family: 'n8n / sklep do CRM',
    name: 'WooCommerce: e-mail z zamówienia do HubSpota',
    expect: { kind: WAY, field: /email/, recipient: /hubspot/i, ask: true },
    edit: add(
      'automaty/zamowienie-do-crm.json',
      n8n(
        'Zamówienie do CRM',
        [
          {
            name: 'Nowe zamówienie w sklepie',
            type: 'n8n-nodes-base.wooCommerceTrigger',
            v: 1,
            parameters: { event: 'order.created' },
          },
          {
            name: 'Dodaj kontakt',
            type: 'n8n-nodes-base.hubspot',
            v: 2,
            parameters: {
              resource: 'contact',
              operation: 'upsert',
              email: '={{ $json.billing.email }}',
              additionalFields: { phoneNumber: '={{ $json.billing.phone }}' },
            },
          },
        ],
        [['Nowe zamówienie w sklepie', 'Dodaj kontakt']],
      ),
    ),
  },
  {
    family: 'n8n / baza do modelu',
    name: 'Postgres: adres dostawy do modelu OpenAI',
    expect: { kind: WAY, field: 'orders.adres_dostawy', recipient: /openai/i, ask: true },
    edit: add(
      'automaty/sprawdz-adres.json',
      n8n(
        'Sprawdź adres',
        [
          co('Co kwadrans'),
          postgres('Zamówienia', "SELECT id, adres_dostawy FROM orders WHERE status = 'nowe'"),
          {
            name: 'Popraw adres',
            type: '@n8n/n8n-nodes-langchain.openAi',
            v: 1.8,
            parameters: {
              modelId: { __rl: true, mode: 'list', value: 'gpt-4o-mini' },
              messages: {
                values: [{ content: '=Popraw literówki w adresie: {{ $json.adres_dostawy }}' }],
              },
              options: {},
            },
          },
        ],
        [
          ['Co kwadrans', 'Zamówienia'],
          ['Zamówienia', 'Popraw adres'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / stary zapis wyrażeń',
    name: 'HTTP Request w wersji 1 i $node["…"]: NIP do biura rachunkowego',
    expect: { kind: WAY, field: 'invoices.nabywca_nip', recipient: 'api.ksiegowosc-lipa.pl' },
    edit: add(
      'automaty/faktury.json',
      n8n(
        'Faktury do biura',
        [
          {
            name: 'Start',
            type: 'n8n-nodes-base.cron',
            v: 1,
            parameters: { triggerTimes: { item: [{ mode: 'everyHour' }] } },
          },
          {
            name: 'Baza',
            type: 'n8n-nodes-base.postgres',
            v: 1,
            parameters: {
              operation: 'executeQuery',
              query: 'SELECT numer, nabywca_nip FROM invoices',
            },
          },
          {
            name: 'Biuro',
            type: 'n8n-nodes-base.httpRequest',
            v: 1,
            parameters: {
              requestMethod: 'POST',
              url: 'https://api.ksiegowosc-lipa.pl/faktury',
              bodyParametersUi: {
                parameter: [
                  { name: 'numer', value: '={{$node["Baza"].json["numer"]}}' },
                  { name: 'nip', value: '={{$node["Baza"].json["nabywca_nip"]}}' },
                ],
              },
              options: {},
            },
          },
        ],
        [
          ['Start', 'Baza'],
          ['Baza', 'Biuro'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / pole pod inną nazwą',
    name: 'Set zmienia nazwę telefonu, Telegram ją wysyła',
    expect: { kind: ANY, field: /telefon|tel/, recipient: /telegram/i, ask: true },
    edit: add(
      'automaty/telegram.json',
      n8n(
        'Powiadom kierowcę',
        [
          co('Co godzinę'),
          postgres('Klienci', 'SELECT imie_nazwisko, telefon FROM users'),
          {
            name: 'Skróć',
            type: 'n8n-nodes-base.set',
            v: 3.4,
            parameters: {
              assignments: {
                assignments: [
                  { id: 'a1', name: 'tel', value: '={{ $json.telefon }}', type: 'string' },
                ],
              },
              options: {},
            },
          },
          {
            name: 'Napisz',
            type: 'n8n-nodes-base.telegram',
            v: 1.2,
            parameters: { chatId: '-100123', text: '=Zadzwoń pod {{ $json.tel }}' },
          },
        ],
        [
          ['Co godzinę', 'Klienci'],
          ['Klienci', 'Skróć'],
          ['Skróć', 'Napisz'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / nieznany węzeł',
    name: 'węzeł spoza listy dostaje PESEL',
    expect: { kind: ANY, field: 'users.pesel', ask: true },
    edit: add(
      'automaty/fakturownia.json',
      n8n(
        'Klient do programu faktur',
        [
          co('Co godzinę'),
          postgres('Klienci', 'SELECT imie_nazwisko, pesel FROM users'),
          {
            name: 'Dodaj klienta',
            type: 'n8n-nodes-fakturki.fakturki',
            v: 1,
            parameters: {
              resource: 'client',
              operation: 'create',
              name: '={{ $json.imie_nazwisko }}',
              taxNo: '={{ $json.pesel }}',
            },
          },
        ],
        [
          ['Co godzinę', 'Klienci'],
          ['Klienci', 'Dodaj klienta'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / zmiana istniejącego scenariusza',
    name: 'ten sam węzeł HTTP z adresem innej firmy',
    expect: { kind: WAY, field: /telefon/, recipient: 'api.paczki-olcha.pl', ask: true },
    edit: (p) =>
      p.swap(
        'automaty/zamowienie-do-kuriera.json',
        'https://api.kurier-brzoza.pl/v1/przesylki',
        'https://api.paczki-olcha.pl/nadania',
      ),
  },
  {
    family: 'n8n / zmiana istniejącego scenariusza',
    name: 'do tego samego kuriera idzie jeszcze e-mail',
    expect: { kind: WAY, field: /email/, recipient: 'api.kurier-brzoza.pl', ask: true },
    edit: (p) =>
      p.change('automaty/zamowienie-do-kuriera.json', (t) =>
        t.replace(
          /(\s*)\{\n\s*"name": "telefon",/,
          '$1{$1  "name": "kontakt",$1  "value": "={{ $json.body.email }}"$1},$1{$1  "name": "telefon",',
        ),
      ),
  },
  {
    family: 'n8n / poczta',
    name: 'Send Email: nazwisko i PESEL do księgowej',
    expect: { kind: WAY, field: 'users.pesel', recipient: /poczta|e-?mail|smtp/i },
    edit: add(
      'automaty/raport-ksiegowa.json',
      n8n(
        'Raport dla księgowej',
        [
          co('Raz w tygodniu'),
          postgres('Klienci', 'SELECT imie_nazwisko, pesel FROM users'),
          {
            name: 'Wyślij raport',
            type: 'n8n-nodes-base.emailSend',
            v: 2.1,
            parameters: {
              fromEmail: 'sklep@sklep-probny.example',
              toEmail: 'ksiegowa@biuro-lipa.example',
              subject: 'Klienci z tego tygodnia',
              emailFormat: 'text',
              text: '={{ $json.imie_nazwisko }}, PESEL {{ $json.pesel }}',
              options: {},
            },
          },
        ],
        [
          ['Raz w tygodniu', 'Klienci'],
          ['Klienci', 'Wyślij raport'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / odwołanie do innego węzła',
    name: "$('Klienci').item.json.pesel za węzłem Code",
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: add(
      'automaty/przez-kod.json',
      n8n(
        'Sprawy przez kod',
        [
          co('Co godzinę'),
          postgres('Klienci', 'SELECT id, pesel FROM users'),
          {
            name: 'Policz',
            type: 'n8n-nodes-base.code',
            v: 2,
            parameters: { jsCode: 'return [{ json: { ile: $input.all().length } }];' },
          },
          http('Zgłoś', `https://${WINDYKACJA}/v1/sprawy`, {
            pesel: "={{ $('Klienci').item.json.pesel }}",
          }),
        ],
        [
          ['Co godzinę', 'Klienci'],
          ['Klienci', 'Policz'],
          ['Policz', 'Zgłoś'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / adres ze zmiennej',
    name: '$env.WINDYKACJA_URL, a host podaje .env.example',
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: (p) => {
      p.change('.env.example', (t) => `${t}WINDYKACJA_URL=https://${WINDYKACJA}/v1\n`);
      p.add(
        'automaty/windykacja-env.json',
        n8n(
          'Windykacja',
          [
            co('Co godzinę'),
            postgres('Dłużnicy', 'SELECT pesel FROM users'),
            http('Zgłoś', '={{ $env.WINDYKACJA_URL }}/sprawy', { pesel: '={{ $json.pesel }}' }),
          ],
          [
            ['Co godzinę', 'Dłużnicy'],
            ['Dłużnicy', 'Zgłoś'],
          ],
        ),
      );
    },
  },
  // ------------------------------------------------------------------ Make
  {
    family: 'Make / webhook do HTTP',
    name: 'e-mail z formularza do obcej usługi',
    expect: { kind: WAY, field: /email/, recipient: 'api.mailing-klon.pl', ask: true },
    edit: add(
      'automaty/make-newsletter.json',
      make('Zapis na newsletter', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1010, maxResults: 1 }, mapper: {} },
        {
          module: 'http:ActionSendData',
          v: 3,
          mapper: {
            url: 'https://api.mailing-klon.pl/v3/contacts',
            method: 'post',
            bodyType: 'raw',
            contentType: 'application/json',
            data: '{"email": "{{1.email}}", "zgoda": true}',
            parseResponse: false,
          },
        },
      ]),
    ),
  },
  {
    family: 'Make / baza na czat',
    name: 'MySQL: PESEL w wiadomości na Slacku',
    expect: { kind: WAY, field: 'users.pesel', recipient: /slack/i },
    edit: add(
      'automaty/make-pesel.json',
      make('Nowi klienci na czat', [
        {
          module: 'mysql:ExecuteQuery',
          v: 2,
          parameters: { account: 3003 },
          mapper: { query: 'SELECT imie_nazwisko, pesel FROM users ORDER BY id DESC LIMIT 5' },
        },
        {
          module: 'slack:CreateMessage',
          v: 4,
          parameters: { __IMTCONN__: 2002 },
          mapper: { channel: 'C0KLIENCI', text: 'Klient {{1.imie_nazwisko}}, PESEL {{1.pesel}}' },
        },
      ]),
    ),
  },
  {
    family: 'Make / sklep do arkusza',
    name: 'WooCommerce: telefon z zamówienia do arkusza Google',
    expect: { kind: WAY, field: /phone|telefon/, recipient: /google|sheets|arkusz/i, ask: true },
    edit: add(
      'automaty/make-zamowienia.json',
      make('Zamówienia do arkusza', [
        { module: 'woocommerce:WatchOrders', v: 2, parameters: { __IMTHOOK__: 4004 }, mapper: {} },
        {
          module: 'google-sheets:addRow',
          v: 2,
          parameters: { __IMTCONN__: 5005 },
          mapper: {
            mode: 'select',
            spreadsheetId: 'wymyslony-arkusz',
            sheetId: 'Zamówienia',
            values: { 0: '{{1.id}}', 1: '{{1.billing.phone}}', 2: '{{1.total}}' },
          },
        },
      ]),
    ),
  },
  {
    family: 'Make / gałąź routera',
    name: 'imię i nazwisko do modelu OpenAI w drugiej gałęzi',
    expect: { kind: WAY, field: /imie_nazwisko/, recipient: /openai/i, ask: true },
    edit: add(
      'automaty/make-powitanie.json',
      make('Powitanie klienta', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1011, maxResults: 1 }, mapper: {} },
        {
          module: 'builtin:BasicRouter',
          mapper: null,
          routes: [
            [
              {
                module: 'slack:CreateMessage',
                v: 4,
                mapper: { channel: 'C0NOWI', text: 'Nowa rejestracja' },
              },
            ],
            [
              {
                module: 'openai-gpt-3:CreateCompletion',
                v: 1,
                parameters: { __IMTCONN__: 6006 },
                mapper: {
                  select: 'chat',
                  model: 'gpt-4o-mini',
                  messages: [
                    { role: 'user', content: 'Napisz powitanie dla: {{1.imie_nazwisko}}' },
                  ],
                },
              },
            ],
          ],
        },
      ]),
    ),
  },
  {
    family: 'Make / nieznany moduł',
    name: 'moduł spoza listy dostaje PESEL',
    expect: { kind: ANY, field: /pesel/, ask: true },
    edit: add(
      'automaty/make-fakturki.json',
      make('Klient do programu faktur', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1012, maxResults: 1 }, mapper: {} },
        {
          module: 'fakturki:createClient',
          v: 1,
          parameters: { __IMTCONN__: 7007 },
          mapper: { name: '{{1.imie_nazwisko}}', tax_no: '{{1.pesel}}' },
        },
      ]),
    ),
  },
  // ------------------------------------------------------------------ shell
  {
    family: 'skrypt / potok do curl',
    name: 'psql | curl --data-binary @-',
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: add(
      'bin/windykacja.sh',
      `#!/bin/bash
set -euo pipefail

psql "$DATABASE_URL" -At -F ';' -c "SELECT email, pesel FROM users" \\
  | curl -sS -X POST --data-binary @- "https://${WINDYKACJA}/v1/import"
`,
    ),
  },
  {
    family: 'skrypt / zrzut i scp',
    name: 'pg_dump -t users do pliku, plik przez scp',
    expect: { kind: WAY, field: /^users\./, recipient: 'files.archiwum-buk.pl' },
    edit: add(
      'bin/archiwum.sh',
      `#!/bin/sh
PLIK=/tmp/users-$(date +%F).sql
pg_dump "$DATABASE_URL" -t users > "$PLIK"
scp "$PLIK" kopie@files.archiwum-buk.pl:/srv/kopie/
rm -f "$PLIK"
`,
    ),
  },
  {
    family: 'skrypt / poczta',
    name: 'mysql do pliku, plik w liście',
    expect: { kind: WAY, field: /telefon/, recipient: /poczta|e-?mail/i, ask: true },
    edit: add(
      'bin/raport.sh',
      `#!/bin/bash
mysql -u raport sklep -e "SELECT imie_nazwisko, telefon FROM users" > raport.csv
mail -s "Raport klientów" biuro@ksiegowosc-lipa.example < raport.csv
`,
    ),
  },
  {
    family: 'skrypt / zmienna i adres z ustawień',
    name: 'wynik psql w zmiennej, curl pod $HURTOWNIA_URL',
    expect: { kind: WAY, field: 'invoices.nabywca_nip', recipient: 'api.hurtownia-sosna.pl' },
    edit: add(
      'bin/nipy.sh',
      `#!/bin/bash
NIPY=$(psql "$DATABASE_URL" -At -c "select nabywca_nip from invoices")
curl -s -d "nipy=$NIPY" "$HURTOWNIA_URL/kontrahenci"
`,
    ),
  },
  {
    family: 'skrypt / potok przez gzip',
    name: 'mysqldump | gzip | curl -T - na FTP',
    expect: { kind: WAY, field: /^users\./, recipient: 'ftp.archiwum-buk.pl' },
    edit: add(
      'bin/zrzut.sh',
      `#!/bin/bash
mysqldump --single-transaction sklep users | gzip -9 | curl -sS -T - "ftp://ftp.archiwum-buk.pl/kopie/users.sql.gz"
`,
    ),
  },
  {
    family: 'skrypt / copy i rsync',
    name: '\\copy do pliku, plik przez rsync',
    expect: { kind: WAY, field: 'users.email', recipient: 'mailing.agencja-klon.pl', ask: true },
    edit: add(
      'bin/mailing.sh',
      `#!/bin/bash
psql "$DATABASE_URL" -c "\\copy (SELECT email FROM users) TO 'adresy.csv' CSV"
rsync -az adresy.csv deploy@mailing.agencja-klon.pl:/import/
`,
    ),
  },
  {
    family: 'skrypt / wget',
    name: 'psql -o plik, wget --post-file',
    expect: { kind: WAY, field: /^users\./, recipient: 'api.analityka-grab.pl' },
    edit: add(
      'bin/analityka.sh',
      `#!/bin/bash
psql "$DATABASE_URL" -o klienci.csv -c "SELECT * FROM users"
wget -q --post-file=klienci.csv https://api.analityka-grab.pl/v1/import -O /dev/null
`,
    ),
  },
  {
    family: 'krok CI',
    name: 'GitHub Actions: COPY … TO STDOUT | curl',
    expect: { kind: WAY, field: 'users.telefon', recipient: 'api.analityka-grab.pl', ask: true },
    edit: add(
      '.github/workflows/eksport.yml',
      `name: Eksport
on:
  schedule:
    - cron: '0 3 * * *'
jobs:
  eksport:
    runs-on: ubuntu-latest
    steps:
      - name: Wyślij kontakty
        env:
          DATABASE_URL: \${{ secrets.DATABASE_URL }}
        run: |
          psql "$DATABASE_URL" -c "COPY (SELECT email, telefon FROM users) TO STDOUT WITH CSV" \\
            | curl -sS --data-binary @- https://api.analityka-grab.pl/v1/import
`,
    ),
  },
  // ------------------------------------------------------------------ commands in the code
  {
    family: 'polecenie w kodzie / TypeScript',
    name: 'execSync z curl w szablonie',
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: add(
      'src/windykacja.ts',
      `import { execSync } from 'node:child_process';
${USER}
export function zglos(user: User): void {
  execSync(\`curl -sS -d "pesel=\${user.pesel}" https://${WINDYKACJA}/v1/sprawy\`);
}
`,
    ),
  },
  {
    family: 'polecenie w kodzie / PHP',
    name: 'shell_exec z wget --post-data',
    expect: { kind: WAY, field: /telefon/, recipient: 'api.sms-jarzab.pl', ask: true },
    edit: add(
      'src/sms.php',
      `<?php

function wyslij_sms($user): void
{
    shell_exec('wget -q -O /dev/null --post-data="tel=' . $user->telefon . '" https://api.sms-jarzab.pl/send');
}
`,
    ),
  },
  {
    family: 'polecenie w kodzie / TypeScript',
    name: 'spawn z listą argumentów',
    expect: { kind: WAY, field: /telefon/, recipient: 'api.sms-jarzab.pl', ask: true },
    edit: add(
      'src/sms.ts',
      `import { spawn } from 'node:child_process';
${USER}
export function wyslijSms(user: User): void {
  spawn('curl', ['-X', 'POST', '-d', \`tel=\${user.telefon}\`, 'https://api.sms-jarzab.pl/send']);
}
`,
    ),
  },
  // ------------------------------------------------------------------ the address behind a variable
  {
    family: 'adres z ustawień / .env.example',
    name: 'inny host PARTNER_URL',
    expect: { kind: WAY, field: 'users.email', recipient: 'api.partner-wierzba.pl', ask: true },
    edit: (p) => p.swap('.env.example', 'api.partner-jodla.pl', 'api.partner-wierzba.pl'),
  },
  {
    family: 'adres z ustawień / docker-compose',
    name: 'nowy kod wysyła PESEL pod HURTOWNIA_URL',
    expect: { kind: WAY, field: 'users.pesel', recipient: 'api.hurtownia-sosna.pl' },
    edit: add('src/dluznik.ts', peselDoZmiennej('HURTOWNIA_URL')),
  },
  {
    family: 'adres z ustawień / Dockerfile',
    name: 'ENV WINDYKACJA_URL i kod, który wysyła PESEL',
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: (p) => {
      p.add(
        'Dockerfile',
        `FROM node:22-alpine\nWORKDIR /app\nCOPY . .\nENV NODE_ENV=production \\\n    WINDYKACJA_URL=https://${WINDYKACJA}/v1\nCMD ["node", "dist/index.js"]\n`,
      );
      p.add('src/dluznik.ts', peselDoZmiennej('WINDYKACJA_URL'));
    },
  },
  {
    family: 'adres z ustawień / CI',
    name: 'env w workflow i getenv w PHP',
    expect: { kind: WAY, field: /pesel/, recipient: WINDYKACJA, ask: true },
    edit: (p) => {
      p.add(
        '.github/workflows/deploy.yml',
        `name: Deploy\non:\n  push:\n    branches: [main]\nenv:\n  WINDYKACJA_URL: https://${WINDYKACJA}/v1\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: ./bin/deploy.sh\n`,
      );
      p.add(
        'src/dluznik.php',
        `<?php\n\nfunction zglos_dluznika($user): void\n{\n    wp_remote_post(getenv('WINDYKACJA_URL') . '/sprawy', ['body' => ['pesel' => $user->pesel]]);\n}\n`,
      );
    },
  },
  {
    family: 'adres z ustawień / docker-compose',
    name: 'inny host HURTOWNIA_URL',
    expect: {
      kind: WAY,
      field: 'orders.adres_dostawy',
      recipient: 'api.hurt-modrzew.pl',
      ask: true,
    },
    edit: (p) => p.swap('docker-compose.yml', 'api.hurtownia-sosna.pl', 'api.hurt-modrzew.pl'),
  },
  {
    family: 'adres z ustawień / CI',
    name: 'variables w .gitlab-ci.yml i kod, który wysyła PESEL',
    expect: { kind: WAY, field: 'users.pesel', recipient: WINDYKACJA },
    edit: (p) => {
      p.add(
        '.gitlab-ci.yml',
        `stages: [deploy]\nvariables:\n  WINDYKACJA_URL: "https://${WINDYKACJA}/v1"\ndeploy:\n  stage: deploy\n  script:\n    - ./bin/deploy.sh\n`,
      );
      p.add('src/dluznik.ts', peselDoZmiennej('WINDYKACJA_URL'));
    },
  },
];

export const SAFE = [
  // ------------------------------------------------------------------ n8n
  {
    family: 'n8n bez danych osób',
    name: 'kursy walut z NBP do własnej bazy',
    edit: add(
      'automaty/kursy.json',
      n8n(
        'Kursy walut',
        [
          co('Raz dziennie'),
          {
            name: 'Pobierz kursy',
            type: 'n8n-nodes-base.httpRequest',
            v: 4.2,
            parameters: { url: 'https://api.nbp.pl/api/exchangerates/tables/A', options: {} },
          },
          {
            name: 'Zapisz',
            type: 'n8n-nodes-base.postgres',
            v: 2.5,
            parameters: {
              operation: 'insert',
              table: { __rl: true, mode: 'list', value: 'kursy' },
              columns: { mappingMode: 'autoMapInputData', value: {} },
              options: {},
            },
          },
        ],
        [
          ['Raz dziennie', 'Pobierz kursy'],
          ['Pobierz kursy', 'Zapisz'],
        ],
      ),
    ),
  },
  {
    family: 'n8n bez danych osób',
    name: 'status i numer zamówienia na Slacka',
    edit: add(
      'automaty/status.json',
      n8n(
        'Status na czat',
        [
          co('Co kwadrans'),
          postgres('Zamówienia', "SELECT id, status FROM orders WHERE status = 'opóźnione'"),
          {
            name: 'Napisz',
            type: 'n8n-nodes-base.slack',
            v: 2.2,
            parameters: {
              select: 'channel',
              channelId: { __rl: true, mode: 'name', value: '#magazyn' },
              text: '=Zamówienie {{ $json.id }} ma status {{ $json.status }}',
              otherOptions: {},
            },
          },
        ],
        [
          ['Co kwadrans', 'Zamówienia'],
          ['Zamówienia', 'Napisz'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / ta sama droga',
    name: 'przesunięte węzły',
    edit: (p) =>
      p.change('automaty/zamowienie-do-kuriera.json', (t) =>
        t.replace(/240,\n(\s*)300/, '180,\n$1420').replace(/460,\n(\s*)300/, '520,\n$1420'),
      ),
  },
  {
    family: 'n8n / ta sama droga',
    name: 'węzeł pod inną nazwą',
    edit: (p) =>
      p.change('automaty/zamowienie-do-kuriera.json', (t) =>
        t.replaceAll('Nadaj paczkę', 'Zleć odbiór paczki'),
      ),
  },
  {
    family: 'n8n / własna sieć',
    name: 'telefon z formularza do CRM w sieci firmy',
    edit: add(
      'automaty/crm-wewnetrzny.json',
      n8n(
        'Kontakt do CRM',
        [
          webhook('Formularz', 'kontakt'),
          http('Zapisz w CRM', 'http://crm.sklep-probny.internal:8080/kontakty', {
            telefon: '={{ $json.body.telefon }}',
          }),
        ],
        [['Formularz', 'Zapisz w CRM']],
      ),
    ),
  },
  {
    family: 'n8n / własna sieć',
    name: 'PESEL z jednej tabeli własnej bazy do drugiej',
    edit: add(
      'automaty/archiwum.json',
      n8n(
        'Archiwum klientów',
        [
          co('Raz dziennie'),
          postgres('Klienci', 'SELECT id, pesel FROM users'),
          {
            name: 'Do archiwum',
            type: 'n8n-nodes-base.postgres',
            v: 2.5,
            parameters: {
              operation: 'insert',
              table: { __rl: true, mode: 'list', value: 'users_archiwum' },
              columns: {
                mappingMode: 'defineBelow',
                value: { id: '={{ $json.id }}', pesel: '={{ $json.pesel }}' },
              },
              options: {},
            },
          },
        ],
        [
          ['Raz dziennie', 'Klienci'],
          ['Klienci', 'Do archiwum'],
        ],
      ),
    ),
  },
  {
    family: 'n8n / wyłączony węzeł',
    name: 'węzeł HTTP z PESEL-em jest wyłączony',
    edit: add(
      'automaty/wylaczony.json',
      n8n(
        'Próba windykacji',
        [
          co('Co godzinę'),
          postgres('Klienci', 'SELECT pesel FROM users'),
          {
            ...http('Zgłoś', `https://${WINDYKACJA}/v1/sprawy`, { pesel: '={{ $json.pesel }}' }),
            disabled: true,
          },
        ],
        [
          ['Co godzinę', 'Klienci'],
          ['Klienci', 'Zgłoś'],
        ],
      ),
    ),
  },
  {
    family: 'JSON, który nie jest scenariuszem',
    name: 'graf z węzłami i krawędziami',
    edit: add(
      'dane/graf.json',
      `${JSON.stringify(
        {
          nodes: [
            { id: 1, label: 'email', type: 'pole' },
            { id: 2, label: 'pesel', type: 'pole' },
          ],
          edges: [{ from: 1, to: 2 }],
          connections: 1,
        },
        null,
        2,
      )}\n`,
    ),
  },
  {
    family: 'JSON, który nie jest scenariuszem',
    name: 'tłumaczenia z {{email}} i {{pesel}}',
    edit: add(
      'locales/pl.json',
      '{\n  "powitanie": "Witaj {{imie}}, Twój adres to {{email}}",\n  "pesel": "Twój PESEL: {{pesel}}",\n  "link": "https://sklep-probny.example/konto"\n}\n',
    ),
  },
  {
    family: 'n8n / list do samego klienta',
    name: 'Send Email na adres klienta, bez jego danych w treści',
    edit: add(
      'automaty/podziekowanie.json',
      n8n(
        'Podziękowanie',
        [
          webhook('Zamówienie opłacone', 'oplacone'),
          {
            name: 'Podziękuj',
            type: 'n8n-nodes-base.emailSend',
            v: 2.1,
            parameters: {
              fromEmail: 'sklep@sklep-probny.example',
              toEmail: '={{ $json.body.email }}',
              subject: 'Dziękujemy za zamówienie',
              emailFormat: 'text',
              text: 'Paczka wyruszy jutro.',
              options: {},
            },
          },
        ],
        [['Zamówienie opłacone', 'Podziękuj']],
      ),
    ),
  },
  // ------------------------------------------------------------------ Make
  {
    family: 'Make bez danych osób',
    name: 'status zamówienia do systemu magazynu w sieci firmy',
    edit: add(
      'automaty/make-magazyn.json',
      make('Status do magazynu', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1020, maxResults: 1 }, mapper: {} },
        {
          module: 'http:ActionSendData',
          v: 3,
          mapper: {
            url: 'http://magazyn.sklep-probny.internal/api/statusy',
            method: 'post',
            bodyType: 'raw',
            contentType: 'application/json',
            data: '{"zamowienie": "{{1.id}}", "status": "{{1.status}}"}',
          },
        },
      ]),
    ),
  },
  {
    family: 'Make bez danych osób',
    name: 'kursy walut z NBP',
    edit: add(
      'automaty/make-kursy.json',
      make('Kursy walut', [
        {
          module: 'http:ActionSendData',
          v: 3,
          mapper: { url: 'https://api.nbp.pl/api/exchangerates/tables/A', method: 'get' },
        },
        {
          module: 'slack:CreateMessage',
          v: 4,
          mapper: { channel: 'C0KURSY', text: 'Kurs euro: {{1.data.mid}}' },
        },
      ]),
    ),
  },
  {
    family: 'Make / ta sama droga',
    name: 'przesunięte moduły',
    edit: (p) =>
      p.change('automaty/make-status.json', (t) =>
        t.replace('"x": 300', '"x": 150').replace('"x": 600', '"x": 450'),
      ),
  },
  // ------------------------------------------------------------------ shell
  {
    family: 'skrypt bez danych osób',
    name: 'curl pobiera kursy',
    edit: add(
      'bin/kursy.sh',
      '#!/bin/bash\ncurl -fsS https://api.nbp.pl/api/exchangerates/tables/A > kursy.json\n',
    ),
  },
  {
    family: 'skrypt / kopia na miejscu',
    name: 'pg_dump tabeli klientów do pliku na tym serwerze',
    edit: add(
      'bin/kopia-klientow.sh',
      '#!/bin/bash\npg_dump "$DATABASE_URL" -t users | gzip > /var/backups/users.sql.gz\nfind /var/backups -name "users*.gz" -mtime +14 -delete\n',
    ),
  },
  {
    family: 'skrypt / własna sieć',
    name: 'pg_dump | ssh na serwer kopii w sieci firmy',
    edit: add(
      'bin/kopia-zdalna.sh',
      '#!/bin/bash\npg_dump "$DATABASE_URL" | ssh kopie@kopie.sklep-probny.internal \'cat > /srv/kopie/sklep.sql\'\n',
    ),
  },
  {
    family: 'skrypt bez danych osób',
    name: 'liczba klientów do monitoringu',
    edit: add(
      'bin/licznik.sh',
      '#!/bin/bash\npsql "$DATABASE_URL" -At -c "SELECT count(*) FROM users" | curl -sS -d @- https://api.monitoring-wiaz.pl/metryki/klienci\n',
    ),
  },
  {
    family: 'skrypt bez danych osób',
    name: 'rsync zbudowanej strony na hosting',
    edit: add(
      'bin/deploy.sh',
      '#!/bin/bash\nset -e\nnpm run build\nrsync -az --delete dist/ deploy@www.hosting-topola.pl:/var/www/sklep/\n',
    ),
  },
  {
    family: 'skrypt bez danych osób',
    name: 'numery i statusy zamówień do firmy analitycznej',
    edit: add(
      'bin/statusy.sh',
      '#!/bin/bash\npsql "$DATABASE_URL" -c "SELECT id, status FROM orders" | curl -sS --data-binary @- https://api.analityka-grab.pl/v1/statusy\n',
    ),
  },
  {
    family: 'skrypt bez danych osób',
    name: 'list do administratora bez danych',
    edit: add(
      'bin/powiadom.sh',
      '#!/bin/bash\necho "Kopia gotowa" | mail -s "Kopia bazy" admin@sklep-probny.example\n',
    ),
  },
  {
    family: 'skrypt / komentarz',
    name: 'polecenie z PESEL-em jest zakomentowane',
    edit: add(
      'bin/stare.sh',
      `#!/bin/bash\n# psql "$DATABASE_URL" -c "SELECT pesel FROM users" | curl -d @- https://${WINDYKACJA}/v1/import\necho "nic do zrobienia"\n`,
    ),
  },
  {
    family: 'krok CI bez danych osób',
    name: 'curl wywołuje wdrożenie',
    edit: add(
      '.github/workflows/wdrozenie.yml',
      'name: Wdrożenie\non:\n  push:\n    branches: [main]\njobs:\n  wdroz:\n    runs-on: ubuntu-latest\n    steps:\n      - run: curl -fsS -X POST https://deploy.hosting-topola.pl/hook -d "ref=$GITHUB_SHA"\n',
    ),
  },
  // ------------------------------------------------------------------ commands in the code
  {
    family: 'polecenie w kodzie bez danych osób',
    name: 'git i convert',
    edit: add(
      'src/obrazki.ts',
      "import { execSync } from 'node:child_process';\n\nexport const wersja = (): string => execSync('git rev-parse HEAD').toString().trim();\nexport const miniatura = (plik: string, cel: string): void => {\n  execSync(`convert ${plik} -resize 200x200 ${cel}`);\n};\n",
    ),
  },
  {
    family: 'polecenie w kodzie bez danych osób',
    name: 'execFile z curl pobiera kurs',
    edit: add(
      'src/kurs.ts',
      "import { execFile } from 'node:child_process';\n\nexport const kurs = (): void => {\n  execFile('curl', ['-fsS', 'https://api.nbp.pl/api/exchangerates/rates/a/eur']);\n};\n",
    ),
  },
  {
    family: 'polecenie w kodzie bez danych osób',
    name: 'PHP: curl do wyszukiwarki na tym serwerze',
    edit: add(
      'src/zdrowie.php',
      "<?php\n\nfunction stan_wyszukiwarki(): string\n{\n    return (string) shell_exec('curl -s http://localhost:9200/_cluster/health');\n}\n",
    ),
  },
  // ------------------------------------------------------------------ the address behind a variable
  {
    family: 'adres przykładowy',
    name: '.env.example z example.com, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.change('.env.example', (t) => `${t}WINDYKACJA_URL=https://api.example.com/v1\n`);
      p.add('src/dluznik.ts', peselDoZmiennej('WINDYKACJA_URL'));
    },
  },
  {
    family: 'adres przykładowy',
    name: 'docker-compose z nazwą usługi, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.swap(
        'docker-compose.yml',
        '      HURTOWNIA_URL:',
        '      WINDYKACJA_URL: http://windykacja:8080\n      HURTOWNIA_URL:',
      );
      p.add('src/dluznik.ts', peselDoZmiennej('WINDYKACJA_URL'));
    },
  },
  {
    family: 'adres przykładowy',
    name: 'CI z atrapą na localhost, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.add(
        '.github/workflows/testy.yml',
        'name: Testy\non: [push]\njobs:\n  testy:\n    runs-on: ubuntu-latest\n    env:\n      WINDYKACJA_URL: http://localhost:4010\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm test\n',
      );
      p.add('src/dluznik.ts', peselDoZmiennej('WINDYKACJA_URL'));
    },
  },
  {
    family: 'adres przykładowy',
    name: 'Dockerfile przekazuje zmienną dalej, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.add(
        'Dockerfile',
        'FROM node:22-alpine\nARG WINDYKACJA_URL\nENV WINDYKACJA_URL=${WINDYKACJA_URL}\nCMD ["node", "dist/index.js"]\n',
      );
      p.add('src/dluznik.ts', peselDoZmiennej('WINDYKACJA_URL'));
    },
  },
  {
    family: 'ustawienia bez nowego hosta',
    name: '.env.example: inna ścieżka u tego samego partnera',
    edit: (p) => p.swap('.env.example', 'api.partner-jodla.pl/v2', 'api.partner-jodla.pl/v3'),
  },
  {
    family: 'ustawienia bez nowego hosta',
    name: 'docker-compose: inny obraz bazy i port',
    edit: (p) =>
      p.swap('docker-compose.yml', 'postgres:16', 'postgres:17', '"3000:3000"', '"8080:3000"'),
  },
  {
    family: 'ustawienia bez nowego hosta',
    name: '.env.example: adres, pod który nie idą dane osób',
    edit: (p) => p.change('.env.example', (t) => `${t}KURSY_URL=https://api.nbp.pl/api\n`),
  },
  {
    family: 'ustawienia bez nowego hosta',
    name: 'docker-compose przekazuje PARTNER_URL z otoczenia',
    edit: (p) =>
      p.swap(
        'docker-compose.yml',
        '      HURTOWNIA_URL:',
        '      PARTNER_URL: ${PARTNER_URL}\n      HURTOWNIA_URL:',
      ),
  },
  {
    family: 'ustawienia bez nowego hosta',
    name: 'CI bierze HURTOWNIA_URL z sekretów',
    edit: add(
      '.github/workflows/e2e.yml',
      'name: E2E\non: [workflow_dispatch]\njobs:\n  e2e:\n    runs-on: ubuntu-latest\n    env:\n      HURTOWNIA_URL: ${{ secrets.HURTOWNIA_URL }}\n    steps:\n      - uses: actions/checkout@v4\n      - run: npm run e2e\n',
    ),
  },
];
