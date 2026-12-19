import { db } from '../lib/db';
import log from '../lib/log';
import { fingerprint, fullName, lastDigits, stars, withoutContact } from '../lib/format.js';

const SMS_GATEWAY_URL = process.env.SMS_GATEWAY_URL!;

export async function remind(visitId: number): Promise<void> {
  const visit = await db.visit.findUniqueOrThrow({ where: { id: visitId }, include: { patient: true } });
  const { patient } = visit;
  log.info('przypomnienie', { visit: visit.code }); // EXPECT-NONE
  log.info(`Wysyłam do ${patient.phone}`); // EXPECT: contact -> log
  await fetch(SMS_GATEWAY_URL, { // EXPECT: contact -> http
    method: 'POST',
    body: JSON.stringify({ to: patient.phone, text: 'Wizyta jutro' }),
  });
  log.debug('imię', fullName(patient)); // EXPECT: identity -> log
  log.info('numer', lastDigits(patient.phone)); // EXPECT: contact -> log [mask]
  log.info('klucz', fingerprint(patient.pesel)); // EXPECT: government_id -> log [hash]
  log.warn({ pesel: stars(patient.pesel) }); // EXPECT: government_id -> log [mask]
  log.info('pacjent', withoutContact({ phone: patient.phone, email: patient.email, room: patient.room })); // EXPECT-NONE
}

export async function list() {
  const patients = await db.patient.findMany({ select: { id: true, room: true } });
  console.log(patients); // EXPECT-NONE
  const emails = (await db.patient.findMany()).map((p) => p.email);
  console.log(emails.join(', ')); // EXPECT: contact -> log
  for (const p of await db.patient.findMany({ where: { status: 'active' } })) {
    if (p.phone.length < 9) log.error('zły numer', { id: p.id }); // EXPECT-NONE
    log.info(p.city); // EXPECT: location -> log
  }
}

export async function failing(id: number) {
  const p = await db.patient.findFirst({ where: { id } });
  try {
    await db.patient.update({ where: { id }, data: { status: 'sent' } }); // EXPECT-NONE
  } catch (err) {
    log.error('nie udało się', { id, err }); // EXPECT-NONE
    throw new Error('Nie zapisano');
  }
  const hasEmail = Boolean(p?.email);
  log.info({ hasEmail, count: p?.email?.length }); // EXPECT-NONE
  const label = p?.lastName ?? 'brak';
  log.info({ label }); // EXPECT: identity -> log
}
