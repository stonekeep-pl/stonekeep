import { createHash } from 'node:crypto';
export interface Person { firstName: string; lastName: string }
export const fullName = (p: Person): string => `${p.firstName} ${p.lastName}`;
export function lastDigits(value: string): string {
  return value.slice(-3);
}
export function fingerprint(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
export const stars = (value: string) => value.replace(/\d(?=\d{2})/g, '*');
export function withoutContact<T extends { phone?: string; email?: string }>(o: T) {
  const { phone, email, ...rest } = o;
  return rest;
}
