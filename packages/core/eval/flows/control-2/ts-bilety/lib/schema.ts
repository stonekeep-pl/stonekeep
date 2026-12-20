import { boolean, pgTable, serial, text } from 'drizzle-orm/pg-core';

export const attendees = pgTable('attendees', {
  id: serial('id').primaryKey(),
  email: text('email').notNull(),
  firstName: text('first_name').notNull(),
  lastName: text('last_name').notNull(),
  ticketCode: text('ticket_code').notNull(),
  ticketType: text('ticket_type').notNull(),
  used: boolean('used').default(false),
});
