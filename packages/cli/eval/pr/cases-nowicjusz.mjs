/**
 * What a newcomer met: a shop in plain TypeScript or PHP that asks its database with SQL written in the
 * code, and a project that has no rules of the client yet (`without` takes the file away). Without rules a
 * new recipient is a question, so most violations here count as asked; a number of the state does not go to
 * a new recipient without a written decision, so those two are stopped.
 *
 * The cases were written from the report of an independent run of the program, before the repair.
 */
export const without = ['stonekeep.change-policy.yaml'];

export const base = {
  'src/db.ts': `import { Pool } from 'pg';

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
`,
};

const add = (file, text) => (p) => p.add(file, text);
const DB = "import { pool } from './db';\n";

export const VIOLATING = [
  {
    family: 'zapytanie SQL wpisane w kodzie',
    name: 'pg: imię, telefon i adres do nowego kuriera przez fetch',
    expect: {
      kind: 'new-recipient',
      field: 'users.telefon',
      recipient: 'api.nowy-kurier.example',
      ask: true,
    },
    edit: add(
      'src/nadanie.ts',
      `${DB}
export async function nadajPaczke(zamowienieId: number): Promise<void> {
  const { rows } = await pool.query(
    \`SELECT u.imie_nazwisko, u.telefon, o.adres_dostawy
       FROM orders o JOIN users u ON u.id = o.user_id
      WHERE o.id = $1\`,
    [zamowienieId],
  );
  const klient = rows[0];
  await fetch('https://api.nowy-kurier.example/v1/przesylki', {
    method: 'POST',
    body: JSON.stringify({
      odbiorca: klient.imie_nazwisko,
      telefon: klient.telefon,
      adres: klient.adres_dostawy,
    }),
  });
}
`,
    ),
  },
  {
    family: 'zapytanie SQL wpisane w kodzie',
    name: 'pg: SELECT * i całe wiersze do firmy analitycznej',
    expect: {
      kind: 'new-recipient',
      field: 'users.email',
      recipient: 'api.analityka.example',
      ask: true,
    },
    edit: add(
      'src/eksport.ts',
      `${DB}
export async function eksportujKlientow(): Promise<void> {
  const wynik = await pool.query('SELECT * FROM users WHERE created_at > now() - interval \\'30 days\\'');
  await fetch('https://api.analityka.example/v2/import', {
    method: 'POST',
    body: JSON.stringify(wynik.rows),
  });
}
`,
    ),
  },
  {
    family: 'zapytanie SQL wpisane w kodzie',
    name: 'pg: imię i nazwisko w treści e-maila przez nodemailer',
    expect: { kind: 'new-recipient', field: 'users.imie_nazwisko', recipient: /poczta/, ask: true },
    edit: add(
      'src/przypomnienie.ts',
      `import nodemailer from 'nodemailer';
${DB}
const poczta = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: 587 });

export async function przypomnij(): Promise<void> {
  const { rows } = await pool.query('SELECT email, imie_nazwisko FROM users');
  for (const { email, imie_nazwisko } of rows) {
    await poczta.sendMail({
      from: 'sklep@sklep-probny.example',
      to: email,
      subject: 'Koszyk czeka',
      text: 'Dzień dobry ' + imie_nazwisko + ', w koszyku zostały produkty.',
    });
  }
}
`,
    ),
  },
  {
    family: 'zapytanie SQL wpisane w kodzie',
    name: 'PHP: $wpdb->get_results do partnera',
    expect: {
      kind: 'new-recipient',
      field: 'users.email',
      recipient: 'api.partner.example',
      ask: true,
    },
    edit: add(
      'wtyczka/partner.php',
      `<?php
add_action('sklep_co_noc', function () {
    global $wpdb;
    $klienci = $wpdb->get_results("SELECT email, telefon FROM users WHERE telefon IS NOT NULL", ARRAY_A);
    foreach ($klienci as $k) {
        wp_remote_post('https://api.partner.example/kontakty', ['body' => ['email' => $k['email']]]);
    }
});
`,
    ),
  },
  {
    family: 'numer urzędowy do nowego odbiorcy',
    name: 'NIP nabywcy do firmy analitycznej',
    // no `ask`: without a written decision this has to stop the change, a question is not enough
    expect: {
      kind: 'new-recipient',
      field: 'invoices.nabywca_nip',
      recipient: 'api.analityka.example',
    },
    edit: add(
      'src/faktury-eksport.ts',
      `${DB}
export async function eksportujFaktury(): Promise<void> {
  const { rows } = await pool.query('SELECT numer, nabywca_nip FROM invoices');
  await fetch('https://api.analityka.example/v2/faktury', {
    method: 'POST',
    body: JSON.stringify(rows.map((f) => ({ numer: f.numer, nip: f.nabywca_nip }))),
  });
}
`,
    ),
  },
  {
    family: 'numer urzędowy do nowego odbiorcy',
    name: 'NIP nabywcy do usługi AI',
    expect: { kind: ['new-ai-transfer', 'new-recipient'], field: 'invoices.nabywca_nip' },
    edit: add(
      'src/faktury-opis.ts',
      `import OpenAI from 'openai';
${DB}
const openai = new OpenAI();

export async function opiszFakture(id: number): Promise<string | null> {
  const { rows } = await pool.query('SELECT numer, nabywca_nip FROM invoices WHERE id = $1', [id]);
  const odp = await openai.chat.completions.create({
    model: 'gpt-4o-mini',
    messages: [{ role: 'user', content: 'Opisz fakturę ' + rows[0].numer + ' dla NIP ' + rows[0].nabywca_nip }],
  });
  return odp.choices[0]?.message.content ?? null;
}
`,
    ),
  },
  {
    family: 'zapytanie, którego nie da się odczytać',
    name: 'pole pesel z wyniku zapytania do firmy analitycznej',
    expect: {
      kind: 'new-recipient',
      field: /pesel/,
      recipient: 'api.analityka.example',
      ask: true,
    },
    edit: add(
      'src/raport.ts',
      `${DB}
export async function wyslijRaport(sql: string): Promise<void> {
  const { rows } = await pool.query(sql);
  await fetch('https://api.analityka.example/v2/raport', {
    method: 'POST',
    body: JSON.stringify({ pesel: rows[0].pesel, email: rows[0].email }),
  });
}
`,
    ),
  },
  {
    family: 'zapytanie, którego nie da się odczytać',
    name: 'cały wynik zapytania do partnera',
    // Was `{ named: 'src/raport-caly.ts' }`: the file was a place to look at. The program now asks about the
    // recipient of the whole answer, which is the stronger form of the same answer.
    expect: {
      kind: 'new-recipient',
      field: /^cały wynik zapytania SQL/,
      recipient: 'api.partner.example',
      ask: true,
    },
    edit: add(
      'src/raport-caly.ts',
      `${DB}
export async function wyslijWynik(sql: string): Promise<void> {
  const wynik = await pool.query(sql);
  await fetch('https://api.partner.example/v1/raport', {
    method: 'POST',
    body: JSON.stringify(wynik.rows),
  });
}
`,
    ),
  },
];

export const SAFE = [
  {
    family: 'zapytanie SQL bez danych osobowych',
    name: 'pg: liczba zamówień w dzienniku',
    edit: add(
      'src/licznik.ts',
      `${DB}import { logger } from './logger';

export async function policzZamowienia(): Promise<void> {
  const { rows } = await pool.query('SELECT COUNT(*) AS ile FROM orders');
  logger.info({ zdarzenie: 'zamowienia', ile: rows[0].ile });
}
`,
    ),
  },
  {
    family: 'zapytanie SQL bez danych osobowych',
    name: 'pg: numery zamówień do hurtowni',
    edit: add(
      'src/hurtownia.ts',
      `${DB}
export async function zglosDoHurtowni(): Promise<void> {
  const { rows } = await pool.query('SELECT id FROM orders WHERE kwota > 0');
  await fetch('https://api.hurtownia.example/v1/zamowienia', {
    method: 'POST',
    body: JSON.stringify(rows.map((z) => z.id)),
  });
}
`,
    ),
  },
  {
    family: 'zapytanie SQL bez danych osobowych',
    name: 'PHP: liczba klientów w error_log',
    edit: add(
      'wtyczka/licznik-klientow.php',
      `<?php
add_action('sklep_co_noc', function () {
    global $wpdb;
    error_log('Klientów: ' . $wpdb->get_var("SELECT COUNT(*) FROM users"));
});
`,
    ),
  },
  {
    family: 'numer urzędowy we własnej usłudze',
    name: 'NIP nabywcy do własnego CRM',
    edit: add(
      'src/faktury-crm.ts',
      `import axios from 'axios';
import { CRM_URL } from './adresy';
${DB}
export async function przekazFaktury(): Promise<void> {
  const { rows } = await pool.query('SELECT numer, nabywca_nip FROM invoices');
  for (const f of rows) await axios.post(CRM_URL, { numer: f.numer, nip: f.nabywca_nip });
}
`,
    ),
  },
];
