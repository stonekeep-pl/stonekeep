import { db } from '@/lib/db';
import { ask, askAzure, summarise } from '@/lib/ai';
import { writeFileSync, appendFileSync } from 'node:fs';

type VisitWithPatient = Awaited<ReturnType<typeof load>>;

async function load(id: number) {
  return db.visit.findUnique({ where: { id }, include: { patient: true } });
}

function buildPrompt(visit: VisitWithPatient): string {
  const lines: string[] = [];
  lines.push('Podsumuj wizytę.');
  lines.push(`Pacjent: ${visit!.patient.firstName}`);
  lines.push('Rozpoznanie: ' + visit!.diagnosis);
  return lines.join('\n');
}

export async function summary(id: number) {
  const visit = await load(id);
  const text = await ask(buildPrompt(visit));
  console.info('gotowe', id); // EXPECT-NONE
  return text;
}

export async function where(id: number) {
  const { patient } = (await load(id))!;
  const question = ['Jaka przychodnia jest blisko', patient.city].join(' ');
  return askAzure(question);
}

export async function mailHint(id: number) {
  const p = await db.patient.findUnique({ where: { id } });
  return summarise('Adres: ' + p!.email);
}

export async function report() {
  const rows = await db.patient.findMany();
  const csv = rows.map((r) => [r.id, r.lastName, r.phone].join(';')).join('\n');
  writeFileSync('raport.csv', csv); // EXPECT: identity -> export; contact -> export
  writeFileSync('liczba.txt', String(rows.length)); // EXPECT-NONE
  appendFileSync('pokoje.txt', rows.map((r) => r.room).join()); // EXPECT-NONE
}
