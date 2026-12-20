import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import type { PolicyHolder } from '@prisma/client';
import { analytics, logger } from './clients';

const MAIL_API_URL = process.env.MAIL_API_URL ?? '';
const ARCHIVE_KEY = Buffer.from(process.env.ARCHIVE_KEY ?? '', 'hex');

export async function sendClaimMail(holder: PolicyHolder, claimNumber: string) {
  const payload = { to: holder.email, subject: `Zgloszenie ${claimNumber}`, body: 'Sprawa jest w toku.' };
  await fetch(MAIL_API_URL, { method: 'POST', body: JSON.stringify(payload) }); // EXPECT: contact -> http
  logger.info('claim mail sent', { holderId: holder.id, claimNumber }); // EXPECT-NONE
}

export function trackClaimPaid(holder: PolicyHolder, claimNumber: string) {
  const userId = createHash('sha256').update(holder.email).digest('hex');
  analytics.track({ userId, event: 'claim_paid', properties: { claimNumber } }); // EXPECT: contact -> analytics [hash]
  analytics.track({ anonymousId: String(holder.id), event: 'claim_seen' }); // EXPECT-NONE
}

export function sealForArchive(holder: PolicyHolder) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', ARCHIVE_KEY, iv);
  const sealed = Buffer.concat([cipher.update(holder.pesel, 'utf8'), cipher.final()]);
  fs.appendFileSync('archive.bin', sealed); // EXPECT: government_id -> export [encrypt]
  fs.appendFileSync('archive.idx', `${holder.id}\n`); // EXPECT-NONE
}

export class ClaimCase {
  holderEmail: string;
  ref: string;

  constructor(holder: PolicyHolder, ref: string) {
    this.holderEmail = holder.email;
    this.ref = ref;
  }

  describe() {
    logger.info(`case ${this.ref}`); // EXPECT-NONE
    logger.info(`case ${this.ref} for ${this.holderEmail}`); // EXPECT: contact -> log
  }
}

export function quietCopy(holder: PolicyHolder) {
  let contact = holder.email;
  contact = 'brak@example.invalid';
  logger.info('quiet copy', { contact }); // EXPECT-NONE
}
