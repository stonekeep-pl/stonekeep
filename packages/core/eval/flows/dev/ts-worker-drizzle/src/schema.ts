import { integer, pgTable, serial, text } from 'drizzle-orm/pg-core';
export const drivers = pgTable('drivers', {
  id: serial('id').primaryKey(),
  fullName: text('full_name'),
  phone: text('phone'),
  licencePlate: text('licence_plate'),
  birthDate: text('birth_date'),
  shift: integer('shift'),
});
