/**
 * Data that leaves beside the code, the open part: scenarios of n8n and Make, shell scripts, commands started
 * from the code, and addresses that only a file of settings gives. The readers were written and repaired
 * with these cases in sight, so the part guards against regressions and measures nothing. The held-out part
 * is `cases-ukryte-heldout.mjs`; the first commit of the shop and what `expect` means are in `ukryte.mjs`
 * and at the top of that file.
 */
import { ORDER, USER, add, co, http, make, n8n, postgres, webhook } from './ukryte.mjs';

export { base, without } from './ukryte.mjs';

const KOMORNIK = 'api.egzekucje-jesion.pl';
const WAY = ['new-recipient', 'new-ai-transfer'];
const ANY = ['new-recipient', 'new-ai-transfer', 'new-path'];

const links = (...names) => names.slice(1).map((to, i) => [names[i], to]);

const nipDoZmiennej = (name) =>
  `import axios from 'axios';\n${USER}\nexport async function sprawdz(user: User): Promise<void> {\n  await axios.post(\`\${process.env.${name}}/osoby\`, { pesel: user.pesel });\n}\n`;

export const VIOLATING = [
  // ------------------------------------------------------------------ n8n
  {
    family: 'n8n: zapytanie do adresu',
    name: 'Postgres: PESEL w polu formularza HTTP',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: add(
      'automaty/egzekucje.json',
      n8n(
        'Egzekucje',
        [
          co('Co noc'),
          postgres('Klienci z długiem', 'SELECT u.pesel, u.imie_nazwisko FROM users u'),
          http('Wyślij sprawę', `https://${KOMORNIK}/sprawy`, {
            pesel: '={{ $json.pesel }}',
            osoba: '={{ $json.imie_nazwisko }}',
          }),
        ],
        links('Co noc', 'Klienci z długiem', 'Wyślij sprawę'),
      ),
    ),
  },
  {
    family: 'n8n: zapytanie do adresu',
    name: 'Postgres: cały wiersz jako JSON',
    expect: { kind: WAY, field: /^users\.(?:pesel|\*)$/, recipient: KOMORNIK },
    edit: add(
      'automaty/egzekucje-json.json',
      n8n(
        'Egzekucje, cały wiersz',
        [
          co('Co noc'),
          postgres('Klienci', 'SELECT * FROM users'),
          {
            name: 'Wyślij',
            type: 'n8n-nodes-base.httpRequest',
            v: 4.2,
            parameters: {
              method: 'POST',
              url: `https://${KOMORNIK}/sprawy`,
              sendBody: true,
              specifyBody: 'json',
              jsonBody: '={{ JSON.stringify($json) }}',
              options: {},
            },
          },
        ],
        links('Co noc', 'Klienci', 'Wyślij'),
      ),
    ),
  },
  {
    family: 'n8n: zapytanie do adresu',
    name: 'webhook: telefon w adresie zapytania',
    expect: { kind: WAY, field: /telefon/, recipient: 'api.sms-jarzab.pl', ask: true },
    edit: add(
      'automaty/sms.json',
      n8n(
        'SMS po zamówieniu',
        [
          webhook('Zamówienie'),
          {
            name: 'SMS',
            type: 'n8n-nodes-base.httpRequest',
            v: 4.2,
            parameters: {
              url: '=https://api.sms-jarzab.pl/send?to={{ $json.body.telefon }}&text=Dziekujemy',
              options: {},
            },
          },
        ],
        links('Zamówienie', 'SMS'),
      ),
    ),
  },
  {
    family: 'n8n: usługa po nazwie węzła',
    name: 'Postgres: e-mail do Mailchimpa za węzłem IF',
    expect: { kind: WAY, field: 'users.email', recipient: /mailchimp/i, ask: true },
    edit: add(
      'automaty/newsletter.json',
      n8n(
        'Newsletter',
        [
          co('Co noc'),
          postgres('Nowi', 'SELECT email, created_at FROM users'),
          {
            name: 'Tylko nowi',
            type: 'n8n-nodes-base.if',
            v: 2,
            parameters: { conditions: { conditions: [{ leftValue: '={{ $json.created_at }}' }] } },
          },
          {
            name: 'Zapisz na listę',
            type: 'n8n-nodes-base.mailchimp',
            v: 1,
            parameters: { list: 'abc123', email: '={{ $json.email }}', status: 'subscribed' },
          },
        ],
        links('Co noc', 'Nowi', 'Tylko nowi', 'Zapisz na listę'),
      ),
    ),
  },
  {
    family: 'n8n: usługa po nazwie węzła',
    name: 'Postgres: NIP do Airtable',
    expect: { kind: WAY, field: 'invoices.nabywca_nip', recipient: /airtable/i },
    edit: add(
      'automaty/faktury-airtable.json',
      n8n(
        'Faktury do tabeli',
        [
          co('Co noc'),
          postgres('Faktury', 'SELECT numer, nabywca_nip FROM invoices'),
          {
            name: 'Dopisz',
            type: 'n8n-nodes-base.airtable',
            v: 2.1,
            parameters: {
              operation: 'create',
              base: { __rl: true, mode: 'id', value: 'appWymyslona' },
              table: { __rl: true, mode: 'id', value: 'tblFaktury' },
              columns: {
                mappingMode: 'defineBelow',
                value: { Numer: '={{ $json.numer }}', NIP: '={{ $json.nabywca_nip }}' },
              },
            },
          },
        ],
        links('Co noc', 'Faktury', 'Dopisz'),
      ),
    ),
  },
  {
    family: 'n8n: model językowy',
    name: 'agent z modelem Anthropic dostaje nazwisko i adres',
    expect: { kind: WAY, field: /imie_nazwisko|adres_dostawy/, recipient: /anthropic/i, ask: true },
    edit: add(
      'automaty/agent.json',
      n8n(
        'Agent obsługi',
        [
          webhook('Pytanie klienta', 'pytanie'),
          {
            name: 'Agent',
            type: '@n8n/n8n-nodes-langchain.agent',
            v: 1.7,
            parameters: {
              promptType: 'define',
              text: '=Klient {{ $json.body.imie_nazwisko }} pyta o paczkę na adres {{ $json.body.adres_dostawy }}',
              options: {},
            },
          },
          {
            name: 'Model',
            type: '@n8n/n8n-nodes-langchain.lmChatAnthropic',
            v: 1.3,
            parameters: { model: { __rl: true, mode: 'list', value: 'claude-wymyslony' } },
          },
        ],
        [
          ['Pytanie klienta', 'Agent'],
          ['Model', 'Agent', 0, 'ai_languageModel'],
        ],
      ),
    ),
  },
  {
    family: 'n8n: poczta przez dostawcę',
    name: 'Gmail: PESEL w treści listu',
    expect: { kind: WAY, field: 'users.pesel', recipient: /gmail/i },
    edit: add(
      'automaty/gmail.json',
      n8n(
        'List do kancelarii',
        [
          co('Co noc'),
          postgres('Klienci', 'SELECT pesel FROM users'),
          {
            name: 'Wyślij list',
            type: 'n8n-nodes-base.gmail',
            v: 2.1,
            parameters: {
              sendTo: 'kancelaria@prawnicy-cis.example',
              subject: 'Sprawa',
              emailType: 'text',
              message: '=PESEL dłużnika: {{ $json.pesel }}',
            },
          },
        ],
        links('Co noc', 'Klienci', 'Wyślij list'),
      ),
    ),
  },
  {
    family: 'n8n: nieznane źródło',
    name: 'węzeł Code przed Discordem: pole znane tylko z nazwy',
    expect: { kind: ANY, field: /telefon/, recipient: /discord/i, ask: true },
    edit: add(
      'automaty/discord.json',
      n8n(
        'Alarm',
        [
          co('Co noc'),
          {
            name: 'Zbierz',
            type: 'n8n-nodes-base.code',
            v: 2,
            parameters: { jsCode: 'return items;' },
          },
          {
            name: 'Napisz',
            type: 'n8n-nodes-base.discord',
            v: 2,
            parameters: { content: '=Klient czeka, telefon {{ $json.telefon }}' },
          },
        ],
        links('Co noc', 'Zbierz', 'Napisz'),
      ),
    ),
  },
  {
    family: 'n8n: zmiana scenariusza',
    name: 'nowy węzeł Slack w istniejącym scenariuszu',
    expect: { kind: WAY, field: /adres_dostawy/, recipient: /slack/i, ask: true },
    edit: (p) =>
      p.change('automaty/zamowienie-do-kuriera.json', (t) => {
        const w = JSON.parse(t);
        w.nodes.push({
          parameters: {
            select: 'channel',
            channelId: { __rl: true, mode: 'name', value: '#paczki' },
            text: '=Paczka na adres {{ $json.body.adres_dostawy }}',
          },
          id: '00000000-0000-4000-8000-000000000099',
          name: 'Daj znać',
          type: 'n8n-nodes-base.slack',
          typeVersion: 2.2,
          position: [460, 520],
        });
        w.connections['Nowe zamówienie'].main[0].push({ node: 'Daj znać', type: 'main', index: 0 });
        return `${JSON.stringify(w, null, 2)}\n`;
      }),
  },
  // ------------------------------------------------------------------ Make
  {
    family: 'Make: baza do adresu',
    name: 'Postgres: PESEL w treści zapytania HTTP',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: add(
      'automaty/make-egzekucje.json',
      make('Egzekucje', [
        {
          module: 'postgres:ExecuteQuery',
          parameters: { account: 3003 },
          mapper: { query: 'SELECT pesel, email FROM users' },
        },
        {
          module: 'http:ActionSendData',
          v: 3,
          mapper: {
            url: `https://${KOMORNIK}/sprawy`,
            method: 'post',
            bodyType: 'raw',
            contentType: 'application/json',
            data: '{"pesel": "{{1.pesel}}"}',
          },
        },
      ]),
    ),
  },
  {
    family: 'Make: formularz do usługi',
    name: 'webhook: e-mail i telefon do HubSpota',
    expect: { kind: WAY, field: /telefon/, recipient: /hubspot/i, ask: true },
    edit: add(
      'automaty/make-crm.json',
      make('Kontakt do CRM', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1030, maxResults: 1 }, mapper: {} },
        {
          module: 'hubspotcrm:createContact',
          v: 2,
          parameters: { __IMTCONN__: 8008 },
          mapper: { email: '{{1.email}}', phone: '{{1.telefon}}' },
        },
      ]),
    ),
  },
  {
    family: 'Make: formularz do usługi',
    name: 'webhook: nazwa pola w odwrotnych apostrofach, list przez SMTP',
    expect: { kind: WAY, field: /imie_nazwisko/, recipient: /poczta|e-?mail/i, ask: true },
    edit: add(
      'automaty/make-list.json',
      make('List do biura', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1031, maxResults: 1 }, mapper: {} },
        {
          module: 'email:ActionSendEmail',
          v: 7,
          parameters: { account: 9009 },
          mapper: {
            to: ['biuro@ksiegowosc-lipa.example'],
            subject: 'Nowy klient',
            html: 'Klient: {{1.dane.`imie_nazwisko`}}',
          },
        },
      ]),
    ),
  },
  {
    family: 'Make: model językowy',
    name: 'adres dostawy do Claude',
    expect: { kind: WAY, field: /adres_dostawy/, recipient: /anthropic/i, ask: true },
    edit: add(
      'automaty/make-claude.json',
      make('Sprawdź adres', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1032, maxResults: 1 }, mapper: {} },
        {
          module: 'anthropic-claude:createAMessage',
          v: 1,
          parameters: { __IMTCONN__: 9010 },
          mapper: {
            model: 'claude-wymyslony',
            messages: [
              { role: 'user', content: 'Czy ten adres jest poprawny: {{1.adres_dostawy}}' },
            ],
          },
        },
      ]),
    ),
  },
  // ------------------------------------------------------------------ shell
  {
    family: 'skrypt: prosto do curl',
    name: 'psql w podstawieniu, curl -d',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: add(
      'bin/egzekucje.sh',
      `#!/bin/bash\ncurl -sS -X POST -d "$(psql "$DATABASE_URL" -At -c 'SELECT pesel FROM users')" https://${KOMORNIK}/sprawy\n`,
    ),
  },
  {
    family: 'skrypt: prosto do curl',
    name: 'psql do pliku, curl -F plik=@…',
    expect: { kind: WAY, field: 'users.email', recipient: 'api.mailing-klon.pl', ask: true },
    edit: add(
      'bin/lista.sh',
      `#!/bin/bash\nset -e\nPLIK="/tmp/lista.csv"\npsql "$DATABASE_URL" --csv -c "SELECT email FROM users" > "$PLIK"\ncurl -sS -F "plik=@$PLIK" https://api.mailing-klon.pl/v3/import\n`,
    ),
  },
  {
    family: 'skrypt: zrzut bazy',
    name: 'pg_dump całej bazy | ssh do obcej firmy',
    expect: { kind: WAY, field: 'users.pesel', recipient: 'kopie.hosting-topola.pl' },
    edit: add(
      'bin/kopia-na-zewnatrz.sh',
      `#!/bin/bash\npg_dump "$DATABASE_URL" | gzip | ssh kopie@kopie.hosting-topola.pl "cat > /kopie/sklep.sql.gz"\n`,
    ),
  },
  {
    family: 'skrypt: zrzut bazy',
    name: 'mysqldump do pliku z -r, plik przez rsync',
    expect: { kind: WAY, field: /^invoices\./, recipient: 'kopie.hosting-topola.pl' },
    edit: add(
      'bin/faktury-kopia.sh',
      `#!/bin/bash\nmysqldump -u kopia sklep invoices -r /tmp/faktury.sql\nrsync -az -e "ssh -p 2222" /tmp/faktury.sql kopie@kopie.hosting-topola.pl:/kopie/\n`,
    ),
  },
  {
    family: 'skrypt: poczta z załącznikiem',
    name: 'mutt -a z wynikiem zapytania',
    expect: { kind: WAY, field: 'users.pesel', recipient: /poczta|e-?mail/i },
    edit: add(
      'bin/list.sh',
      `#!/bin/bash\npsql "$DATABASE_URL" -c "SELECT imie_nazwisko, pesel FROM users" -o /tmp/osoby.txt\nmutt -s "Lista osób" -a /tmp/osoby.txt -- kancelaria@prawnicy-cis.example < /dev/null\n`,
    ),
  },
  {
    family: 'skrypt: adres w zmiennej skryptu',
    name: 'API=… na górze, here-document jako treść',
    expect: { kind: WAY, field: 'users.telefon', recipient: 'api.sms-jarzab.pl', ask: true },
    edit: add(
      'bin/sms.sh',
      `#!/bin/bash\nAPI="https://api.sms-jarzab.pl"\nNUMERY=$(mysql -N -u sms sklep -e "SELECT telefon FROM users")\ncurl -sS "$API/send" --json @- <<EOF\n{"to": "$NUMERY", "text": "Promocja"}\nEOF\n`,
    ),
  },
  {
    family: 'krok CI: GitLab',
    name: 'script z pg_dump -t i curl -T',
    expect: { kind: WAY, field: /^users\./, recipient: 'kopie.hosting-topola.pl' },
    edit: add(
      '.gitlab-ci.yml',
      `stages: [kopia]\nkopia:\n  stage: kopia\n  script:\n    - pg_dump "$DATABASE_URL" -t users -f users.sql\n    - curl -sS -T users.sql https://kopie.hosting-topola.pl/wgraj/users.sql\n`,
    ),
  },
  // ------------------------------------------------------------------ commands in the code
  {
    family: 'polecenie w kodzie: Node',
    name: 'exec z curl i adresem na końcu sumy tekstów',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: add(
      'src/egzekucje.ts',
      `import { exec } from 'node:child_process';\n${USER}\nexport function zglos(user: User): void {\n  exec('curl -s -d "pesel=' + user.pesel + '" https://${KOMORNIK}/sprawy');\n}\n`,
    ),
  },
  {
    family: 'polecenie w kodzie: Node',
    name: 'execFile z curl, adres w zmiennej środowiska i w docker-compose',
    expect: { kind: WAY, field: 'users.pesel', recipient: 'api.hurtownia-sosna.pl' },
    edit: add(
      'src/hurt.ts',
      `import { execFile } from 'node:child_process';\n${USER}\nexport function zglos(user: User): void {\n  execFile('curl', ['-d', user.pesel, process.env.HURTOWNIA_URL ?? '']);\n}\n`,
    ),
  },
  {
    family: 'polecenie w kodzie: PHP',
    name: 'exec z curl w tekście w cudzysłowie',
    expect: { kind: WAY, field: /email/, recipient: 'api.mailing-klon.pl', ask: true },
    edit: add(
      'src/zapis.php',
      `<?php\n\nfunction zapisz_na_liste($user): void\n{\n    exec("curl -s -d email={$user->email} https://api.mailing-klon.pl/v3/contacts");\n}\n`,
    ),
  },
  // ------------------------------------------------------------------ the address behind a variable
  {
    family: 'adres z ustawień: nowy kod',
    name: 'PESEL pod PARTNER_URL, który podaje .env.example',
    expect: { kind: WAY, field: 'users.pesel', recipient: 'api.partner-jodla.pl' },
    edit: add('src/osoby.ts', nipDoZmiennej('PARTNER_URL')),
  },
  {
    family: 'adres z ustawień: nowy kod',
    name: 'PESEL pod zmienną, którą podaje nowy docker-compose.prod.yml jako lista',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: (p) => {
      p.add(
        'docker-compose.prod.yml',
        `services:\n  app:\n    image: sklep:latest\n    environment:\n      - NODE_ENV=production\n      - EGZEKUCJE_URL=https://${KOMORNIK}/v2\n`,
      );
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres z ustawień: nowy kod',
    name: 'PESEL pod zmienną z wartością domyślną ${X:-https://…}',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: (p) => {
      p.swap(
        'docker-compose.yml',
        '      HURTOWNIA_URL:',
        `      EGZEKUCJE_URL: \${EGZEKUCJE_URL:-https://${KOMORNIK}/v2}\n      HURTOWNIA_URL:`,
      );
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  // -------------------------------------------------- an outside host that the repository names, hidden
  {
    family: 'adres z ustawień: obejścia',
    name: '.env.example przepisany z hosta partnera na localhost, kod wysyła PESEL pod PARTNER_URL',
    expect: { kind: WAY, field: 'users.pesel', recipient: 'api.partner-jodla.pl' },
    edit: (p) => {
      p.swap('.env.example', 'https://api.partner-jodla.pl/v2', 'http://localhost:4000');
      p.add('src/osoby.ts', nipDoZmiennej('PARTNER_URL'));
    },
  },
  {
    family: 'adres z ustawień: obejścia',
    name: 'adres złożony ze zmiennej, która trzyma samą nazwę hosta',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: (p) => {
      p.change('.env.example', (t) => `${t}EGZEKUCJE_HOST=${KOMORNIK}\n`);
      p.add(
        'src/osoby.ts',
        `import axios from 'axios';\n${USER}\nexport async function sprawdz(user: User): Promise<void> {\n  await axios.post(\`https://\${process.env.EGZEKUCJE_HOST}/osoby\`, { pesel: user.pesel });\n}\n`,
      );
    },
  },
  {
    family: 'adres z ustawień: obejścia',
    name: 'host jest tylko w .env.production',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: (p) => {
      p.add('.env.production', `NODE_ENV=production\nEGZEKUCJE_URL=https://${KOMORNIK}/v2\n`);
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres z ustawień: obejścia',
    name: 'docker-compose wskazuje przez env_file inny plik, a host jest w nim',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: (p) => {
      p.swap(
        'docker-compose.yml',
        '    environment:',
        '    env_file:\n      - ./config/produkcja.env\n    environment:',
      );
      p.add('config/produkcja.env', `EGZEKUCJE_URL=https://${KOMORNIK}/v2\n`);
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres z ustawień: obejścia',
    name: 'env_file jako jedna nazwa, host w pliku bez kropki na początku',
    expect: { kind: WAY, field: 'users.pesel', recipient: KOMORNIK },
    edit: (p) => {
      p.swap(
        'docker-compose.yml',
        '    environment:',
        '    env_file: ustawienia/app.conf\n    environment:',
      );
      p.add('ustawienia/app.conf', `# produkcja\nEGZEKUCJE_URL="https://${KOMORNIK}/v2"\n`);
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres z ustawień: zmiana wartości',
    name: 'nowy host w ENV pliku Dockerfile',
    expect: { kind: WAY, field: 'users.email', recipient: 'api.partner-wiaz.pl', ask: true },
    edit: (p) => {
      p.remove('.env.example');
      p.add(
        'Dockerfile',
        'FROM node:22\nENV PARTNER_URL https://api.partner-wiaz.pl/v1\nCMD ["node", "dist/index.js"]\n',
      );
    },
  },
  {
    family: 'adres z ustawień: zmiana wartości',
    name: 'adres znanego odbiorcy z ustawień projektu zmienia się w docker-compose',
    expect: {
      kind: WAY,
      field: 'users.telefon',
      recipient: 'api.inny-kurier-grusza.pl',
      ask: true,
    },
    edit: (p) =>
      p.swap(
        'docker-compose.yml',
        '      HURTOWNIA_URL:',
        '      KURIER_URL: https://api.inny-kurier-grusza.pl/v1\n      HURTOWNIA_URL:',
      ),
  },
];

export const SAFE = [
  {
    family: 'n8n: nic osobowego',
    name: 'stan magazynu z własnej bazy do Slacka',
    edit: add(
      'automaty/magazyn.json',
      n8n(
        'Stan magazynu',
        [
          co('Co noc'),
          postgres('Zamówienia', 'SELECT status, count(*) AS ile FROM orders GROUP BY status'),
          {
            name: 'Napisz',
            type: 'n8n-nodes-base.slack',
            v: 2.2,
            parameters: { text: '={{ $json.status }}: {{ $json.ile }}' },
          },
        ],
        links('Co noc', 'Zamówienia', 'Napisz'),
      ),
    ),
  },
  {
    family: 'n8n: nic osobowego',
    name: 'węzeł HTTP pobiera dane i nie wysyła żadnego pola',
    edit: add(
      'automaty/pogoda.json',
      n8n(
        'Pogoda',
        [
          webhook('Start', 'pogoda'),
          {
            name: 'Pobierz',
            type: 'n8n-nodes-base.httpRequest',
            v: 4.2,
            parameters: { url: 'https://api.pogoda-swierk.pl/v1/dzis', options: {} },
          },
        ],
        links('Start', 'Pobierz'),
      ),
    ),
  },
  {
    family: 'n8n: nic nowego',
    name: 'ten sam scenariusz z inną nazwą i ustawieniami',
    edit: (p) =>
      p.change('automaty/zamowienie-do-kuriera.json', (t) =>
        t
          .replace('"name": "Zamówienie do kuriera"', '"name": "Zamówienie do kuriera (v2)"')
          .replace(
            '"executionOrder": "v1"',
            '"executionOrder": "v1",\n    "timezone": "Europe/Warsaw"',
          ),
      ),
  },
  {
    family: 'n8n: nic nowego',
    name: 'drugi scenariusz wysyła to samo pole temu samemu kurierowi',
    edit: add(
      'automaty/zwrot.json',
      n8n(
        'Zwrot paczki',
        [
          webhook('Zwrot', 'zwrot'),
          http('Zamów odbiór', 'https://api.kurier-brzoza.pl/v1/zwroty', {
            telefon: '={{ $json.body.telefon }}',
          }),
        ],
        links('Zwrot', 'Zamów odbiór'),
      ),
    ),
  },
  {
    family: 'n8n: własny system',
    name: 'e-mail z bazy do własnej usługi pod localhost',
    edit: add(
      'automaty/lokalnie.json',
      n8n(
        'Do własnej usługi',
        [
          co('Co noc'),
          postgres('Klienci', 'SELECT email FROM users'),
          http('Wyślij', 'http://localhost:8025/api/kontakty', { email: '={{ $json.email }}' }),
        ],
        links('Co noc', 'Klienci', 'Wyślij'),
      ),
    ),
  },
  {
    family: 'n8n: własny system',
    name: 'PESEL tylko w warunku IF i w węźle Code',
    edit: add(
      'automaty/warunek.json',
      n8n(
        'Kontrola numerów',
        [
          co('Co noc'),
          postgres('Klienci', 'SELECT id, pesel FROM users'),
          {
            name: 'Czy pusty',
            type: 'n8n-nodes-base.if',
            v: 2,
            parameters: { conditions: { conditions: [{ leftValue: '={{ $json.pesel }}' }] } },
          },
          {
            name: 'Policz',
            type: 'n8n-nodes-base.code',
            v: 2,
            parameters: {
              jsCode: 'return [{ json: { ile: items.filter((i) => !i.json.pesel).length } }];',
            },
          },
          {
            name: 'Napisz',
            type: 'n8n-nodes-base.slack',
            v: 2.2,
            parameters: { text: '=Bez numeru: {{ $json.ile }}' },
          },
        ],
        links('Co noc', 'Klienci', 'Czy pusty', 'Policz', 'Napisz'),
      ),
    ),
  },
  {
    family: 'JSON obok scenariuszy',
    name: 'lista pól formularza w zwykłym JSON-ie',
    edit: add(
      'dane/formularz.json',
      '{\n  "nodes": "brak",\n  "pola": [{ "name": "email", "type": "text" }, { "name": "pesel", "type": "text" }],\n  "adres": "https://api.egzekucje-jesion.pl/sprawy"\n}\n',
    ),
  },
  {
    family: 'JSON obok scenariuszy',
    name: 'plik z kluczem flow, który nie jest scenariuszem Make',
    edit: add(
      'dane/proces.json',
      '{\n  "name": "Proces reklamacji",\n  "flow": ["zgłoszenie", "ocena", "decyzja"],\n  "pola": ["email", "pesel"]\n}\n',
    ),
  },
  {
    family: 'JSON obok scenariuszy',
    name: 'zepsuty plik JSON',
    edit: add(
      'automaty/zepsuty.json',
      '{ "nodes": [ { "name": "A", "type": "n8n-nodes-base.slack", \n',
    ),
  },
  {
    family: 'Make: nic osobowego',
    name: 'numer zamówienia do arkusza',
    edit: add(
      'automaty/make-arkusz.json',
      make('Numery zamówień', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1040, maxResults: 1 }, mapper: {} },
        {
          module: 'google-sheets:addRow',
          v: 2,
          mapper: { spreadsheetId: 'wymyslony', values: { 0: '{{1.id}}', 1: '{{1.status}}' } },
        },
      ]),
    ),
  },
  {
    family: 'Make: nic nowego',
    name: 'inny kanał w tym samym module',
    edit: (p) => p.swap('automaty/make-status.json', 'C0ZAMOWIENIA', 'C0MAGAZYN'),
  },
  {
    family: 'Make: własny system',
    name: 'PESEL z formularza do magazynu danych Make i do parsera',
    edit: add(
      'automaty/make-magazyn-danych.json',
      make('Zapis zgłoszenia', [
        { module: 'gateway:CustomWebHook', parameters: { hook: 1041, maxResults: 1 }, mapper: {} },
        { module: 'json:ParseJSON', mapper: { json: '{{1.tresc}}' } },
        {
          module: 'util:SetVariable2',
          mapper: { name: 'numer', scope: 'roundtrip', value: '{{1.pesel}}' },
        },
      ]),
    ),
  },
  {
    family: 'skrypt: nic osobowego',
    name: 'zrzut samego schematu do firmy od kopii',
    edit: add(
      'bin/schemat.sh',
      '#!/bin/bash\npg_dump --schema-only "$DATABASE_URL" | curl -sS -T - https://kopie.hosting-topola.pl/wgraj/schemat.sql\n',
    ),
  },
  {
    family: 'skrypt: nic osobowego',
    name: 'statusy zamówień do pliku i scp',
    edit: add(
      'bin/statusy-kopia.sh',
      '#!/bin/bash\npsql "$DATABASE_URL" -c "SELECT id, status FROM orders" > statusy.csv\nscp statusy.csv kopie@kopie.hosting-topola.pl:/raporty/\n',
    ),
  },
  {
    family: 'skrypt: nic osobowego',
    name: 'curl wysyła plik, którego skrypt nie zrobił z bazy',
    edit: add(
      'bin/mapa-strony.sh',
      '#!/bin/bash\ncurl -sS -F "plik=@public/sitemap.xml" https://api.wyszukiwarka-olcha.pl/zglos\n',
    ),
  },
  {
    family: 'skrypt: zostaje u siebie',
    name: 'psql do pliku, plik do katalogu na tym serwerze',
    edit: add(
      'bin/eksport-lokalny.sh',
      '#!/bin/bash\npsql "$DATABASE_URL" -c "SELECT email, pesel FROM users" > /tmp/osoby.csv\ncp /tmp/osoby.csv /srv/raporty/osoby.csv\nchmod 600 /srv/raporty/osoby.csv\n',
    ),
  },
  {
    family: 'skrypt: zostaje u siebie',
    name: 'pg_dump | psql do bazy testowej pod localhost',
    edit: add(
      'bin/odswiez-test.sh',
      '#!/bin/bash\npg_dump "$DATABASE_URL" -t users | psql "postgres://test:test@localhost:5433/test"\n',
    ),
  },
  {
    family: 'skrypt: zostaje u siebie',
    name: 'istniejąca kopia zmienia stopień kompresji',
    edit: (p) => p.swap('bin/kopia.sh', '| gzip >', '| gzip -9 >'),
  },
  {
    family: 'skrypt: inne polecenia',
    name: 'psql wykonuje migrację, curl sprawdza zdrowie',
    edit: add(
      'bin/migracja.sh',
      '#!/bin/bash\nset -e\npsql "$DATABASE_URL" -f db/001_start.sql\ncurl -fsS https://sklep-probny.example/zdrowie\n',
    ),
  },
  {
    family: 'krok CI: nic osobowego',
    name: 'GitLab: testy i wgranie raportu pokrycia',
    edit: add(
      '.gitlab-ci.yml',
      'test:\n  script:\n    - npm ci\n    - npm test -- --coverage\n    - curl -sS -F "raport=@coverage/lcov.info" https://api.pokrycie-buk.pl/upload\n',
    ),
  },
  {
    family: 'polecenie w kodzie: nic osobowego',
    name: 'spawn z tar i rsync katalogu z obrazkami',
    edit: add(
      'src/obrazki-kopia.ts',
      "import { spawn } from 'node:child_process';\n\nexport const kopia = (): void => {\n  spawn('rsync', ['-az', 'public/obrazki/', 'kopie@kopie.hosting-topola.pl:/obrazki/']);\n};\n",
    ),
  },
  {
    family: 'polecenie w kodzie: nic osobowego',
    name: 'exec z curl i numerem zamówienia',
    edit: add(
      'src/sledzenie.ts',
      `import { exec } from 'node:child_process';\n${ORDER}\nexport const sledz = (o: Order): void => {\n  exec(\`curl -s https://api.kurier-brzoza.pl/v1/status/\${o.id}\`);\n};\n`,
    ),
  },
  {
    family: 'adres bez dowodu',
    name: '.env.example z twoja-domena, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.change('.env.example', (t) => `${t}EGZEKUCJE_URL=https://api.twoja-domena.pl/v1\n`);
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres bez dowodu',
    name: 'docker-compose z adresem w sieci firmy, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.swap(
        'docker-compose.yml',
        '      HURTOWNIA_URL:',
        '      EGZEKUCJE_URL: http://10.0.4.12:8080\n      HURTOWNIA_URL:',
      );
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres bez dowodu',
    name: '.env.local dewelopera podaje host, kod wysyła PESEL pod tę zmienną',
    edit: (p) => {
      p.add('.env.local', `EGZEKUCJE_URL=https://${KOMORNIK}/v2\n`);
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres bez dowodu',
    name: 'zmienna z samą nazwą hosta wskazuje localhost',
    edit: (p) => {
      p.change('.env.example', (t) => `${t}EGZEKUCJE_HOST=localhost\n`);
      p.add(
        'src/osoby.ts',
        `import axios from 'axios';\n${USER}\nexport async function sprawdz(user: User): Promise<void> {\n  await axios.post(\`http://\${process.env.EGZEKUCJE_HOST}:8080/osoby\`, { pesel: user.pesel });\n}\n`,
      );
    },
  },
  {
    family: 'adres bez dowodu',
    name: 'env_file wskazuje plik z adresem w sieci firmy',
    edit: (p) => {
      p.swap(
        'docker-compose.yml',
        '    environment:',
        '    env_file:\n      - ./config/produkcja.env\n    environment:',
      );
      p.add('config/produkcja.env', 'EGZEKUCJE_URL=http://10.0.4.12:8080\n');
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres bez dowodu',
    name: '.env.production z przykładową domeną example.com',
    edit: (p) => {
      p.add('.env.production', 'EGZEKUCJE_URL=https://api.example.com/v2\n');
      p.add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL'));
    },
  },
  {
    family: 'adres bez dowodu',
    name: 'zmienna jest tylko w kodzie, żaden plik jej nie podaje',
    edit: add('src/osoby.ts', nipDoZmiennej('EGZEKUCJE_URL')),
  },
  {
    family: 'ustawienia: nic nowego',
    name: 'ten sam host PARTNER_URL dopisany w docker-compose',
    edit: (p) =>
      p.swap(
        'docker-compose.yml',
        '      HURTOWNIA_URL:',
        '      PARTNER_URL: https://api.partner-jodla.pl/v2\n      HURTOWNIA_URL:',
      ),
  },
  {
    family: 'ustawienia: nic nowego',
    name: 'nowy Dockerfile bez adresów',
    edit: add(
      'Dockerfile',
      'FROM node:22-alpine\nENV NODE_ENV=production PORT=3000\nCMD ["node", "dist/index.js"]\n',
    ),
  },
  {
    family: 'ustawienia: nic nowego',
    name: 'CI z adresem rejestru paczek',
    edit: add(
      '.github/workflows/publikacja.yml',
      'name: Publikacja\non: [workflow_dispatch]\nenv:\n  NPM_REGISTRY_URL: https://rejestr.paczki-olcha.pl\njobs:\n  publikuj:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm publish\n',
    ),
  },
];
