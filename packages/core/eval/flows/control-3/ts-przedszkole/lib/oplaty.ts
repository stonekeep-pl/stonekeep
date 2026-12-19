import { prisma } from './db';

const BANK_URL = process.env.BANK_URL as string;

export async function zleceniePlatnosci(rodzicId: number, kwota: number) {
  const r = await prisma.rodzic.findUnique({ where: { id: rodzicId } });
  if (!r) throw new Error('brak rodzica');
  if (!r.iban) return false;
  const odp = await fetch(BANK_URL, { method: 'POST', body: JSON.stringify({ rachunek: r.iban, kwota, tytul: `czesne ${r.lastName}` }) }); // EXPECT: financial -> http; identity -> http
  return odp.ok;
}

export async function czyMaRachunek(id: number): Promise<boolean> {
  const r = await prisma.rodzic.findUnique({ where: { id } });
  return Boolean(r?.iban);
}
