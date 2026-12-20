import type { Klient } from '@prisma/client';

export function promptStreszczenia(k: Klient, tresc: string): string {
  return `Streść akt dla ${k.firstName} ${k.lastName} (PESEL ${k.pesel}):\n${tresc}`;
}

export function promptBezDanych(rodzaj: string, tresc: string): string {
  return `Streść akt rodzaju ${rodzaj}:\n${tresc}`;
}

export function promptAdres(k: Klient): string {
  return 'Adres klienta: ' + k.address;
}
