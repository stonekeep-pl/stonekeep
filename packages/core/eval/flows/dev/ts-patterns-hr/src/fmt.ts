import type { Employee } from '@prisma/client';
export type Payment = { to: string; title: string };
export const payment = (e: Employee): Payment => ({ to: e.iban, title: `Pensja ${e.last_name}` });
export const initials = (e: Pick<Employee, 'first_name' | 'last_name'>) => e.first_name[0] + e.last_name.charAt(0);
