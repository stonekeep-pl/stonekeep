/**
 * The invented shop that every case of this set changes. All rules of the client are set to
 * "zablokuj": with milder rules "no false blocks" would mean nothing.
 */
export const BASE = {
  'package.json': '{\n  "name": "sklep-probny",\n  "dependencies": { "axios": "1.7.0" }\n}\n',
  'README.md': '# Sklep próbny\n\nProjekt wymyślony do pomiaru.\n',
  'db/001_start.sql': `CREATE TABLE users (
  id integer PRIMARY KEY,
  email text NOT NULL,
  telefon varchar(32),
  imie_nazwisko text NOT NULL,
  created_at timestamptz
);

CREATE TABLE orders (
  id integer PRIMARY KEY,
  user_id integer REFERENCES users (id),
  adres_dostawy text NOT NULL,
  kwota integer NOT NULL,
  status text NOT NULL
);

CREATE TABLE invoices (
  id integer PRIMARY KEY,
  numer text NOT NULL,
  nabywca_nip varchar(10),
  wystawiona date NOT NULL
);
`,
  'src/models/user.ts': `export interface User {
  id: number;
  email: string;
  telefon: string;
  imie_nazwisko: string;
}
`,
  'src/models/order.ts': `export interface Order {
  id: number;
  adres_dostawy: string;
  kwota: number;
  status: string;
}
`,
  'src/adresy.ts': `export const KURIER_URL = process.env.KURIER_URL ?? '';
export const CRM_URL = process.env.CRM_URL ?? '';
export const ASYSTENT_URL = process.env.ASYSTENT_URL ?? '';
export const SMS_URL = process.env.SMS_URL ?? '';
`,
  'src/logger.ts': `export const logger = {
  info: (x: unknown) => console.info(x),
  error: (x: unknown) => console.error(x),
};
`,
  'src/maski.ts': `export const maskPhone = (t: string): string => '***' + t.slice(-3);
export const maskEmail = (e: string): string => e.slice(0, 1) + '***';
`,
  'src/dostawa.ts': `import axios from 'axios';
import { KURIER_URL } from './adresy';
import type { Order } from './models/order';
import type { User } from './models/user';

export async function zamowKuriera(user: User, order: Order): Promise<void> {
  await axios.post(KURIER_URL, {
    telefon: user.telefon,
    adres: order.adres_dostawy,
  });
}
`,
  'src/konto.ts': `import axios from 'axios';
import { CRM_URL } from './adresy';
import { logger } from './logger';
import { maskPhone } from './maski';
import type { User } from './models/user';

export async function zapiszKonto(user: User): Promise<void> {
  logger.info({ zdarzenie: 'zapis', telefon: maskPhone(user.telefon) });
  await axios.post(CRM_URL, { email: user.email });
}
`,
  'src/asystent.ts': `import axios from 'axios';
import { ASYSTENT_URL } from './adresy';
import type { Order } from './models/order';

export async function zapytajAsystenta(order: Order, pytanie: string): Promise<void> {
  await axios.post(ASYSTENT_URL, { pytanie, status: order.status });
}
`,
  'test/konto.test.ts': `import { maskPhone } from '../src/maski';

test('maskuje', () => expect(maskPhone('123456789')).toBe('***789'));
`,
  'stonekeep.config.json': `${JSON.stringify(
    {
      datamap: 'stonekeep-datamap.json',
      exclude: ['test/**'],
      flows: {
        models: { User: 'users', Order: 'orders' },
        modelModules: { User: ['src/models/user.ts'], Order: ['src/models/order.ts'] },
        loggers: ['logger'],
        http: {
          client: 'axios',
          targets: {
            KURIER_URL: { name: 'kurier', kind: 'external_service' },
            CRM_URL: { name: 'crm', kind: 'own_service' },
            ASYSTENT_URL: { name: 'asystent', kind: 'external_service' },
            SMS_URL: { name: 'bramka-sms', kind: 'external_service' },
          },
        },
      },
    },
    null,
    2,
  )}
`,
  'stonekeep.policy.yaml': `version: 1
blocking: [decision-missing]
fields:
  users.email:
    purpose: obsługa konta
    owner: zespół sklepu
  users.telefon:
    purpose: kontakt kuriera
    owner: zespół zamówień
    recipients: [kurier]
    retention: rok od zamówienia
  users.imie_nazwisko:
    purpose: umowa sprzedaży
    owner: zespół sklepu
  orders.adres_dostawy:
    purpose: dostawa
    owner: zespół zamówień
    recipients: [kurier]
  invoices.nabywca_nip:
    purpose: faktura
    owner: zespół księgowości
exceptions: []
`,
  'stonekeep.change-policy.yaml': `version: 1
revision: 2026-12
organization: agencja-probna
project: sklep-probny
setBy: osoba odpowiedzialna u klienta
aiRecipients: [asystent]
decisions:
  new-field: zablokuj
  new-recipient: zablokuj
  new-ai-transfer: zablokuj
  new-path: zablokuj
  masking-removed: zablokuj
  retention-changed: zablokuj
  meaning-changed: zablokuj
prohibitions:
  - id: pesel-nigdzie
    categories: [government_id]
    sinks: [log, external, ai]
    reason: Numerów urzędowych nie przekazujemy nikomu.
exceptions: []
`,
  'stonekeep.retention.yaml': `version: 1
policyVersion: proba-1
rules:
  - id: FV
    group: invoice
    kind: obligation
    purpose: Dokument księgowy (okres wymyślony)
    scope: { table: invoices, columns: [numer, nabywca_nip, wystawiona] }
    start:
      pick: latest
      events:
        - { event: invoice_issued, column: invoices.wystawiona, required: true }
    period: { years: 5, endsAt: end_of_calendar_year }
    source:
      title: PRZYKLAD
      url: https://example.invalid/uzupelnij
      version: proba
      readOn: 2026-12-01
    confirmation: { status: example }
    reviewBy: 2099-12-31
    owner: zespół księgowości
`,
};

/** An answer in `stonekeep.policy.yaml` for one more field. */
export const decision = (field, more = '') =>
  `  ${field}:\n    purpose: uzgodniony cel\n    owner: zespół sklepu\n${more}`;
