import { pgTable, serial, text, integer, timestamp } from 'drizzle-orm/pg-core';

export const zgloszenia = pgTable('zgloszenia', {
  id: serial('id').primaryKey(),
  numer_zamowienia: text('numer_zamowienia').notNull(),
  email: text('email').notNull(),
  telefon: text('telefon'),
  imie: text('imie'),
  tresc: text('tresc').notNull(),
  priorytet: integer('priorytet').default(0),
  utworzono: timestamp('utworzono').defaultNow(),
});

export const raporty = pgTable('raporty', {
  id: serial('id').primaryKey(),
  kontakt: text('kontakt'),
  liczba: integer('liczba'),
});
