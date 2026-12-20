import { pgTable, serial, text, integer } from 'drizzle-orm/pg-core';

export const grupy = pgTable('grupy', {
  id: serial('id').primaryKey(),
  email: text('email'),
  phone: text('phone'),
  firstName: text('first_name'),
  lastName: text('last_name'),
  liczebnosc: integer('liczebnosc'),
});

export const wpisy = pgTable('wpisy', {
  id: serial('id').primaryKey(),
  autor: text('autor'),
  tresc: text('tresc'),
});
