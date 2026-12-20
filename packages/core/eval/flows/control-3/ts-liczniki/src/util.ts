import { createHash } from 'node:crypto';

export function zaokraglij(x: number): number {
  return Math.round(x * 100) / 100;
}

export function anonimowyId(wartosc: string): string {
  return createHash('sha256').update(wartosc).digest('hex').slice(0, 16);
}
